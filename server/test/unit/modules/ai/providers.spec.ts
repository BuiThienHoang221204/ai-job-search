import configuration from 'src/config/configuration.js';
import {
  PROVIDERS,
  findProvider,
  providerIds,
} from 'src/modules/ai/providers/index.js';
import { gemini } from 'src/modules/ai/providers/gemini.js';
import { groq } from 'src/modules/ai/providers/groq.js';
import { kilo } from 'src/modules/ai/providers/kilo.js';
import { opencode } from 'src/modules/ai/providers/opencode.js';
import { opencodeDirect } from 'src/modules/ai/providers/opencode-direct.js';
import { omniroute } from 'src/modules/ai/providers/omniroute.js';
import { openrouter } from 'src/modules/ai/providers/openrouter.js';
import { unorouter } from 'src/modules/ai/providers/unorouter.js';
import { streamsJsonFor } from 'src/modules/ai/utils/catalog.js';

/*
 * Mỗi lõi một file, và thêm lõi mới là thêm một file rồi một dòng trong
 * `index.ts`. Rẻ như vậy thì cũng dễ quên: file mới mà không khai key trong
 * `configuration.ts` sẽ tạo ra một lõi KHÔNG BAO GIỜ chạy được, và nó hỏng một
 * cách im lặng — chuỗi dự phòng chỉ ghi một dòng warn rồi đi tiếp.
 *
 * Test cuối file đóng đúng khe đó.
 */

describe('Sổ đăng ký lõi', () => {
  test('id không trùng nhau', () => {
    expect(new Set(providerIds()).size).toBe(PROVIDERS.length);
  });

  test('tra cứu được theo id, id lạ thì trả undefined', () => {
    expect(findProvider('openrouter')).toBe(openrouter);
    expect(findProvider('khong-ton-tai')).toBeUndefined();
  });

  test('MỌI lõi đã khai đều có key tương ứng trong configuration', () => {
    // Thiếu một dòng ở đây nghĩa là lõi đó luôn bị bỏ qua với lý do "chưa có
    // API key", kể cả khi người dùng đã đặt biến môi trường đúng tên.
    const apiKeys = configuration().ai.apiKeys;
    for (const provider of PROVIDERS) {
      expect(Object.keys(apiKeys)).toContain(provider.id);
    }
  });

  test('lõi nào cũng nói được tên biến môi trường chứa key của nó', () => {
    for (const provider of PROVIDERS) {
      expect(provider.apiKeyEnv).toMatch(/^[A-Z][A-Z0-9_]+$/);
    }
  });
});

describe('Lõi openrouter — đọc capability từ gateway', () => {
  const entry = (params: string[]) => ({ supported_parameters: params });

  test('khai structured_outputs thì nhận', () => {
    expect(
      openrouter.declaresStructuredOutput!(
        entry(['response_format', 'structured_outputs', 'tools']),
      ),
    ).toBe(true);
  });

  test('có response_format nhưng KHÔNG có structured_outputs thì từ chối', () => {
    // Đây đúng là hình dạng của `google/gemma-4-31b-it:free`, và phân biệt được
    // hai trường này mới là điểm mấu chốt: nhiều model nhận response_format
    // nhưng không giữ nổi schema.
    expect(
      openrouter.declaresStructuredOutput!(entry(['response_format', 'tools'])),
    ).toBe(false);
  });

  test('gateway không trả supported_parameters thì coi như từ chối', () => {
    expect(openrouter.declaresStructuredOutput!({})).toBe(false);
    expect(
      openrouter.declaresStructuredOutput!({ supported_parameters: null }),
    ).toBe(false);
  });
});

describe('Lõi kilo — có lời khai nhưng KHÔNG tin', () => {
  test('cố ý không đọc capability, dù /models của kilo có trả supported_parameters', () => {
    /*
     * Đây là chỗ khác OpenRouter, và khác vì một phép đo chứ không vì quên.
     *
     * `tencent/hy3:free` khai `structured_outputs: false` nhưng vẫn trả JSON
     * hợp lệ trên prompt thật, và nó cho kết quả tiếng Việt SẠCH NHẤT trong tất
     * cả model đã thử. Bật bộ lọc theo lời khai ở lõi này là tự loại đúng model
     * tốt nhất. Ai định "cho nhất quán với openrouter" thì đọc lại dòng này.
     */
    expect(kilo.declaresStructuredOutput).toBeUndefined();
  });

  test('chỉ chặn những model đã ĐO là hỏng', () => {
    expect(kilo.knownNoStructuredOutput).toContain(
      'stepfun/step-3.7-flash:free',
    );
    expect(kilo.knownNoStructuredOutput).not.toContain('tencent/hy3:free');
  });
});

describe('Lõi opencode — mù về capability', () => {
  test('KHÔNG có hàm đọc capability, và đó là sự thật về gateway chứ không phải thiếu sót', () => {
    // `GET /zen/v1/models` chỉ trả id, object, created, owned_by. Ngày nào
    // gateway khai thêm thì thêm hàm vào đây; tới lúc đó test này đỏ và đó là
    // lời nhắc đúng chỗ.
    expect(opencode.declaresStructuredOutput).toBeUndefined();
  });

  test('giữ danh sách model đã ĐO là không giữ nổi structured output', () => {
    expect(opencode.knownNoStructuredOutput).toContain('laguna-s-2.1-free');
    expect(opencode.knownNoStructuredOutput).toContain('ling-3.0-tiny-free');
  });

  test('filterModel: chỉ nhận model free ổn định, bỏ model thử nghiệm (preview, alpha) và model tính phí', () => {
    expect(opencode.filterModel!('deepseek-v4.1-flash-free')).toBe(true);
    expect(opencode.filterModel!('step-5-preview-free')).toBe(false);
    expect(opencode.filterModel!('ll-alpha-free')).toBe(false);
    expect(opencode.filterModel!('gpt-4o')).toBe(false);
  });
});

describe('Lõi opencode-direct — gọi thẳng gateway không qua container', () => {
  test('streamsJson là all', () => {
    expect(streamsJsonFor(opencodeDirect, 'mimo-v2.6-flash-free')).toBe(true);
  });

  test('filterModel chỉ nhận model free ổn định hoặc big-pickle, bỏ model thử nghiệm', () => {
    expect(opencodeDirect.filterModel!('mimo-v2.6-flash-free')).toBe(true);
    expect(opencodeDirect.filterModel!('big-pickle')).toBe(true);
    expect(opencodeDirect.filterModel!('step-5-preview-free')).toBe(false);
    expect(opencodeDirect.filterModel!('ll-alpha-free')).toBe(false);
    expect(opencodeDirect.filterModel!('gpt-4o')).toBe(false);
  });
});

describe('Lõi omniroute — gateway không ép được response_format', () => {
  test('khai honorsResponseFormat=false', () => {
    // Đo 2026-09-22: `auto/smart` đi ra `ds-web`, gửi kèm
    // `response_format: {type: json_schema, strict: true}` vẫn nhận lại văn xuôi
    // (finishReason=stop, 648 token). Gỡ dòng này thì mọi tác vụ có schema đi qua
    // gateway lại hỏng với "could not parse the response".
    expect(omniroute.honorsResponseFormat).toBe(false);
  });

  test('các lõi gọi thẳng nhà cung cấp thì KHÔNG khai, tức vẫn ép được', () => {
    expect(openrouter.honorsResponseFormat).toBeUndefined();
    expect(kilo.honorsResponseFormat).toBeUndefined();
  });

  test('gemini khai false: đo 22/12/2026 trên đúng tác vụ upskill.gaps', () => {
    // Prompt thật 33.386 ký tự + schema upskillGapsSchema. Gửi kèm
    // `response_format` thì gemini-3.5-flash-lite, gemini-3.1-flash-lite và
    // gemini-flash-lite-latest đều trả về thứ không khớp schema; nhồi JSON
    // Schema vào system prompt thì cả ba ra đúng trong 2,6-4,9 giây.
    //
    // Dòng này còn tắt streaming (canStream = honorsResponseFormat ||
    // streamsJson === true). Đó mới là phần quan trọng: trên đường stream,
    // lỗi parse bung ra LÚC ĐỌC stream, tức ngoài try/catch của `streamOnce`,
    // nên cả việc đổi chế độ lẫn chuỗi dự phòng đều bị bỏ qua và một model
    // hỏng là chết cả yêu cầu. Đã sập 22/12/2026: upskill qua
    // `/upskill/generate-stream` hỏng sau 2,0 giây, chỉ một lượt gọi duy nhất.
    expect(gemini.honorsResponseFormat).toBe(false);
    expect(gemini.streamsJson).toBeUndefined();
  });

  test('opencode cũng khai false: nay đi qua container bọc CLI, không còn gọi thẳng', () => {
    // Wrapper chỉ chuyển tiếp thân request kiểu OpenAI, không ép định dạng nào.
    expect(opencode.honorsResponseFormat).toBe(false);
    expect(opencode.baseURLEnv).toBe('OPENCODE_SERVICE_URL');
  });

  // Chỉ còn luật "offer gì" của omniroute. Các lệnh CẤM (claude-haiku, router
  // alias, auto/oc/... hỏng, agy/antigravity gemini-3.7…) đã chuyển sang mục
  // `manual` của model-blacklist.json — kiểm ở model-blacklist.spec (isBlocked).
  test('filterModel: nhận ddgw/cfp/grok-cli/kiro/cbai/antigravity/agy và model free; bỏ thứ không khớp luật offer', () => {
    const filter = omniroute.filterModel!;
    expect(filter('ddgw/mistral-small-2603')).toBe(true);
    expect(filter('cfp/zai-org/glm-5.2')).toBe(true);
    expect(filter('grok-cli/grok-4.7')).toBe(true);
    expect(filter('kiro/glm-5')).toBe(true);
    expect(filter('cbai/minimax-m3')).toBe(true);
    expect(filter('antigravity/claude-sonnet-4-6')).toBe(true);
    expect(filter('agy/gemini-3.1-flash-lite')).toBe(true);
    expect(filter('any-provider/qwen-free')).toBe(true);
    expect(filter('oc/big-pickle')).toBe(false);
    expect(filter('dva/swe-1-7')).toBe(false);
    expect(filter('auto/fast')).toBe(false);
    expect(filter('other/openrouter/auto')).toBe(false);
    expect(filter('tllm/GPT_5_4')).toBe(false);
  });
});

describe('Lõi groq — LPU suy luận nhanh, không phải catalog opencode.ai', () => {
  test('khai baseURLEnv: không nằm trong catalog ngoài, phải tự hỏi /models của chính nó', () => {
    expect(groq.baseURLEnv).toBe('GROQ_BASE_URL');
  });

  test('honorsResponseFormat=false — đo thật 2026-09-30, Groq áp chế độ strict của OpenAI', () => {
    // response_format bị Groq từ chối 400 ngay trên schema có .optional()/.default()
    // của match.evaluate: "required is required to be an array including every key
    // in properties". Đường bơm schema vào prompt mới dùng được.
    expect(groq.honorsResponseFormat).toBe(false);
  });

  test('knownNoStructuredOutput và declaresStructuredOutput vẫn để trống — chưa đo từng model riêng lẻ', () => {
    expect(groq.knownNoStructuredOutput).toBeUndefined();
    expect(groq.declaresStructuredOutput).toBeUndefined();
  });

  test('rateLimitFor: TPM là trần thật, gpt-oss-safeguard-20b thấp hơn hẳn 3 model còn lại', () => {
    expect(groq.rateLimitFor?.('openai/gpt-oss-safeguard-20b')).toEqual([
      { kind: 'token', windowMs: 60_000, limit: 2000 },
    ]);
    expect(groq.rateLimitFor?.('openai/gpt-oss-120b')).toEqual([
      { kind: 'token', windowMs: 60_000, limit: 8000 },
      { kind: 'token', windowMs: 24 * 60 * 60 * 1000, limit: 200_000 },
      { kind: 'count', windowMs: 24 * 60 * 60 * 1000, limit: 1000 },
    ]);
  });

  test('rateLimitFor: model Groq mới quét được mà chưa có trong bảng dùng hạn mức chuẩn, không bị coi là vô hạn', () => {
    expect(groq.rateLimitFor?.('meta-llama/llama-9-scout')).toEqual(
      groq.rateLimitFor?.('openai/gpt-oss-120b'),
    );
  });
});

describe('Lõi unorouter — rateLimitFor và filterModel', () => {
  test('đúng 1 lượt/phút/model, đo trực tiếp 2026-10-04', () => {
    expect(unorouter.rateLimitFor?.('bất-kỳ-model-nào:free')).toEqual([
      { kind: 'count', windowMs: 60_000, limit: 1 },
    ]);
  });

  test('filterModel: loại bỏ các checkpoint vẽ ảnh nghệ thuật, giữ model chat', () => {
    const filter = unorouter.filterModel!;
    expect(filter('qwen2.5-coder-32b:free')).toBe(true);
    expect(filter('deepseek-v4-pro:free')).toBe(true);
    expect(filter('gemini-2.5-flash-lite:free')).toBe(true);
    expect(filter('absolutereality:free')).toBe(false);
    expect(filter('albedobase-xl-31:free')).toBe(false);
    expect(filter('cyberrealistic-pony:free')).toBe(false);
    expect(filter('anything-v5:free')).toBe(false);
    expect(filter('dreamshaper:free')).toBe(false);
  });
});

describe('Lõi gemini — rateLimitFor', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const rpmRpd = (rpm: number, rpd: number) => [
    { kind: 'count', windowMs: 60_000, limit: rpm },
    { kind: 'count', windowMs: DAY, limit: rpd },
  ];

  test.each([
    ['models/gemini-3.5-flash-lite', 15, 500],
    ['models/gemini-3.1-flash-lite', 15, 500],
    ['models/gemini-3.6-flash', 5, 20],
    ['models/gemini-robotics-er-2-preview', 5, 20],
    ['models/gemini-2.5-flash', 5, 20],
    ['models/gemini-2.5-flash-lite', 10, 20],
    ['models/gemma-4-31b-it', 30, 14_400],
  ])('%s: RPM %d + RPD %d', (modelId, rpm, rpd) => {
    expect(gemini.rateLimitFor?.(modelId)).toEqual(rpmRpd(rpm, rpd));
  });

  test('id thiếu tiền tố `models/` hoặc model lạ trả undefined', () => {
    expect(gemini.rateLimitFor?.('gemini-2.5-flash')).toBeUndefined();
    expect(gemini.rateLimitFor?.('models/chua-tung-thay')).toBeUndefined();
  });
});

describe('streamsJson — model nào được thử stream', () => {
  test("opencode khai 'all': model nào của bể cũng stream, kể cả model mới xoay vào", () => {
    expect(streamsJsonFor(opencode, 'space-bunny-free')).toBe(true);
    expect(streamsJsonFor(opencode, 'model-chua-tung-thay-free')).toBe(true);
  });

  test('danh sách rỗng thì không model nào stream', () => {
    expect(streamsJsonFor(omniroute, 'kc/openrouter/free')).toBe(false);
  });

  test('danh sách tên thì chỉ đúng tên đó', () => {
    const descriptor = { ...omniroute, streamsJson: ['a-free'] };
    expect(streamsJsonFor(descriptor, 'a-free')).toBe(true);
    expect(streamsJsonFor(descriptor, 'b-free')).toBe(false);
  });
});
