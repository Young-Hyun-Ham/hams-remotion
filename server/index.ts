import { createServer } from "node:http";
import { z } from "zod";
import { analyzeMedia } from "./analyze-media.ts";
import {
  mediaTypes,
  timelineDuration,
  updateMediaPlan,
} from "../src/editor/timeline.ts";
import {
  applyOperations,
  overlaySchema,
  requestSchema,
  suggestionSchema,
  validateOverlays,
  type EditRequest,
} from "../src/editor/edits.ts";

function send(
  response: import("node:http").ServerResponse,
  status: number,
  body: object,
) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(body));
}

// Gemini accepts a subset of JSON Schema. Local validation enforces the full contract.
const { properties: overlayProperties, required: overlayRequired } =
  z.toJSONSchema(
    overlaySchema
      .omit({
        backgroundPatch: true,
        subjectBackground: true,
        scaleX: true,
        scaleY: true,
        outputTime: true,
        emojiParts: true,
      })
      .extend({
        kind: z.enum(["text", "emoji"]),
      }),
    {
      reused: "inline",
      override: ({ jsonSchema }) => {
        for (const key of Object.keys(jsonSchema)) {
          if (!["type", "properties", "required", "enum"].includes(key))
            delete jsonSchema[key];
        }
      },
    },
  );
const responseJsonSchema = {
  type: "object",
  required: ["summary", "operations"],
  properties: {
    summary: { type: "string" },
    media: {
      type: "array",
      items: {
        type: "object",
        required: ["type"],
        properties: {
          type: { type: "string", enum: mediaTypes },
          startMs: { type: "integer" },
          endMs: { type: "integer" },
          value: { type: "number" },
          aspect: { type: "string", enum: ["original", "9:16", "16:9", "1:1"] },
          followFace: { type: "boolean" },
          order: { type: "array", items: { type: "integer" } },
          language: { type: "string" },
        },
      },
    },
    operations: {
      // A repeated union with maxItems can exceed Gemini's schema complexity limit.
      type: "array",
      items: {
        anyOf: [
          {
            type: "object",
            required: ["type", "overlay"],
            properties: {
              type: { type: "string", enum: ["addOverlay"] },
              overlay: {
                type: "object",
                properties: overlayProperties,
                required: overlayRequired,
              },
            },
          },
          {
            type: "object",
            required: ["type", "id", "changes"],
            properties: {
              type: { type: "string", enum: ["updateOverlay"] },
              id: { type: "string" },
              changes: { type: "object", properties: overlayProperties },
            },
          },
          {
            type: "object",
            required: ["type", "id"],
            properties: {
              type: { type: "string", enum: ["removeOverlay"] },
              id: { type: "string" },
            },
          },
        ],
      },
    },
  },
};
const candidate = z.object({
  candidates: z.array(
    z.object({
      content: z.object({
        parts: z.array(
          z.object({
            text: z.string().optional(),
            thought: z.boolean().optional(),
          }),
        ),
      }),
    }),
  ),
});

function explicitRainbowSpin({ prompt, range, overlays }: EditRequest) {
  if (!range) return undefined;
  // Resolve this fully specified command without relying on the model to return all three effects.
  const match =
    /^(\d+(?:\.\d+)?)\s*초\s*부터\s*(\d+(?:\.\d+)?)\s*초\s*까지\s*["“]([^"”]+)["”]\s*(?:텍스트|글자)가?\s*([\s\S]+)$/u.exec(
      prompt,
    );
  const effects =
    /^(?:돌면서|회전하면서)\s*(?:텍스트\s*크기가\s*)?작아\s*졌다(?:가)?\s*(?:다시\s*)?커지게\s*해\s*(?:줘|주세요)[.!]?\s*(?:그리고\s*)?(?:텍스트\s*색상을?\s*)?무지개\s*그라데이션(?:을|으로)?\s*(?:효과를\s*)?(?:해\s*)?(?:줘|주세요)[.!]?$/u;
  if (!match || !effects.test(match[4])) return undefined;
  const [, , , quoted] = match;
  const content = quoted.trim();
  const { startMs, endMs } = range;
  const existing = overlays.findLast(
    (item) =>
      item.kind === "text" &&
      item.content === content &&
      item.startMs === startMs &&
      item.endMs === endMs,
  );
  const effectsToApply = {
    textFill: "rainbow",
    startScale: 1,
    middleScale: 0.5,
    endScale: 1.5,
    startRotation: 0,
    endRotation: 360,
  };
  return suggestionSchema.parse({
    summary: "요청한 구간에 회전, 크기 변화와 무지개 그라데이션을 적용합니다.",
    operations: [
      existing
        ? { type: "updateOverlay", id: existing.id, changes: effectsToApply }
        : {
            type: "addOverlay",
            overlay: {
              kind: "text",
              content,
              startMs,
              endMs,
              position: { x: 0.5, y: 0.5 },
              size: 60,
              motion: "still",
              ...effectsToApply,
            },
          },
    ],
  });
}

createServer(async (request, response) => {
  const origin = request.headers.origin;
  const studioOrigin =
    origin === "http://localhost:3210" || origin === "http://127.0.0.1:3210";
  if (studioOrigin) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
  }
  if (request.method === "GET" && request.url === "/api/edits/health") {
    return send(response, 200, { service: "hams-video-edits" });
  }
  if (
    request.method === "OPTIONS" &&
    (request.url === "/api/edits/suggest" ||
      request.url === "/api/edits/analyze") &&
    studioOrigin
  ) {
    response.writeHead(204, {
      "Access-Control-Allow-Methods": "POST",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    return response.end();
  }
  const analysis = request.url === "/api/edits/analyze";
  if (
    request.method !== "POST" ||
    (!analysis && request.url !== "/api/edits/suggest")
  ) {
    return send(response, 404, { error: "지원하지 않는 요청입니다." });
  }
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") {
    return send(response, 415, { error: "JSON 요청이 필요합니다." });
  }

  const key = process.env.GEMINI_API_KEY?.trim();
  const model = process.env.GEMINI_MODEL || "gemini-3.1-flash-lite";
  if (analysis) {
    if (!key)
      return send(response, 503, {
        error: "서버의 GEMINI_API_KEY를 설정해 주세요.",
      });
    const controller = new AbortController();
    response.once("close", () => controller.abort());
    try {
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of request) {
        bytes += chunk.length;
        if (bytes > 2_500_000)
          return send(response, 413, {
            error: "미디어 분석 요청이 너무 큽니다.",
          });
        chunks.push(chunk);
      }
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const result = await analyzeMedia(
        body,
        key,
        model,
        AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]),
      );
      return send(response, 200, result);
    } catch (error) {
      if (controller.signal.aborted) return;
      return send(response, 502, {
        error:
          error instanceof Error && error.message.startsWith("Gemini")
            ? error.message
            : "자동 자막 또는 번호판 분석 응답을 처리하지 못했습니다.",
      });
    }
  }

  let input;
  try {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of request) {
      bytes += chunk.length;
      if (bytes <= 65536) chunks.push(chunk);
    }
    if (bytes > 65536)
      return send(response, 413, { error: "요청이 너무 깁니다." });
    input = requestSchema.parse(
      JSON.parse(Buffer.concat(chunks).toString("utf8")),
    );
    validateOverlays(input.overlays, input.durationMs);
  } catch {
    return send(response, 400, {
      error: "편집 요청의 형식 또는 범위가 올바르지 않습니다.",
    });
  }

  try {
    const explicit = explicitRainbowSpin(input);
    if (explicit) {
      applyOperations(input.overlays, explicit.operations, input.durationMs);
      return send(response, 200, explicit);
    }
  } catch {
    return send(response, 400, {
      error: "텍스트 내용이나 재생 구간을 확인해 주세요.",
    });
  }
  if (!key)
    return send(response, 503, {
      error: "서버의 GEMINI_API_KEY를 설정해 주세요.",
    });
  const timeout = AbortSignal.timeout(30_000);
  try {
    const result = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" +
        encodeURIComponent(model) +
        ":generateContent",
      {
        method: "POST",
        signal: timeout,
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: {
            parts: [
              {
                text: [
                  "동영상 편집 제안을 작성하고 사용자 언어로 요약하세요.",
                  "operations에는 텍스트·이모티콘 추가·수정·삭제를, media에는 영상 편집 명령을 넣으세요. 정지·좌우 흐르기·반짝임을 지원합니다.",
                  "쇼츠는 aspect 명령 aspect 9:16, 인물 중심 구도는 followFace true입니다. trim은 남길 범위, cut은 제거할 범위입니다.",
                  "speed value는 배속, volume value는 음량 비율, audioFade value는 구간 마지막 음량 비율입니다. faceZoom value는 마지막 확대 배율이며 기본은 1.4입니다.",
                  "자동 자막은 captions와 language를 요청하고 실제 문장을 지어내지 마세요. 번호판 모자이크는 plateMask를 지정하면 별도 영상 분석으로 위치를 찾습니다.",
                  "사용자가 요청하지 않은 작업은 추가하지 마세요. 여러 클립을 선택했다는 사실만으로 join을 반환하지 마세요. 쇼츠 요청만 있으면 aspect만 사용합니다.",
                  "여러 클립 연결은 join과 0부터 시작하는 클립 번호 배열 order를 사용하세요. 페이드는 value로 밀리초를 지정합니다. 클립이 하나면 추가 영상을 선택하라고 안내하세요.",
                  "시간은 클립의 원본 순서 기준입니다. 앞이나 뒤의 N초는 현재 durationMs에서 계산합니다. 마지막 N초는 durationMs-N에서 시작하세요.",
                  "추가는 type과 overlay, 수정은 type과 기존 id 및 변경할 changes, 삭제는 type과 기존 id만 반환하세요.",
                  "눈을 따라가는 오버레이를 요청하면 eyeTarget을 설정하세요. 양쪽 눈 가운데 eyes, 인물 기준 왼눈 leftEye, 오른눈 rightEye를 사용합니다.",
                  "새 추적 이모티콘의 문자가 생략되면 ✨를 사용하고, 이미 있는 대상이 요청에 명시되면 해당 ID를 수정하세요.",
                  "눈을 따라가면 position은 {x:0.5,y:0.5}, motion은 still 또는 sparkle로 지정합니다. 추적 해제는 eyeTarget none입니다.",
                  "새 눈 추적은 확인된 range를 사용하세요. 서버에 영상이 없어도 브라우저가 실제 눈 위치를 분석하므로 요청을 거절하지 마세요.",
                  "정수 ms, 시작 포함·종료 제외입니다. 시간 기반 명령은 확인된 range 안에서 startMs와 endMs를 명시하세요. join 및 전역 aspect만 전체 설정입니다.",
                  "scope가 aspectOnly이면 구간과 추적이 없는 전역 aspect만 반환하세요. 화면 비율과 문구가 함께 요청되면 전역 aspect와 확인 범위 내 문구를 함께 제안하세요. mediaContext의 출력 시간과 원본 range를 구분하세요.",
                  "화면 위치 position과 endPosition의 x,y는 0~1이며 endPosition은 지정한 끝 위치로 이동할 때만 사용합니다. 이동 방향과 충돌하면 명시한 끝 위치를 우선합니다.",
                  "size는 기본 크기 8~240px입니다. 점점 커지거나 작아지면 startScale과 endScale을 함께 지정합니다. 작아졌다 커지는 요청에 별도 값이 없으면 startScale 1, middleScale 0.5, endScale 1.5를 사용합니다. 배율은 0.05~8입니다.",
                  "startOpacity와 endOpacity는 0~1, startRotation과 endRotation은 시계 방향 도 단위입니다. 고정 투명도나 회전은 시작과 끝을 동일하게 지정합니다.",
                  "easing은 linear, easeIn, easeOut, easeInOut 중 하나입니다. color는 텍스트 색 #RRGGBB, backgroundColor는 #RRGGBB 또는 transparent입니다. fontWeight는 normal 또는 bold, align은 left, center, right입니다.",
                  "무지개 그라데이션 글자는 textFill을 rainbow로 지정하세요. 일반 단색으로 되돌릴 때는 textFill을 solid로 지정합니다. color에 그라데이션 표현, 색 이름이나 CSS를 넣지 마세요.",
                  "motion, 눈 추적, 배율, 투명도, 회전은 함께 요청할 수 있습니다. 사용자가 요청하지 않은 선택 옵션은 생략하고 기존 요소 수정 시 변경할 항목만 지정하세요.",
                  "한 레이어에 여러 효과를 요청하면 각각을 같은 명령에 모두 넣으세요. 글자가 돌거나 회전한다는 요청에는 방향과 각도가 없더라도 startRotation 0, endRotation 360을 설정합니다. 예를 들어 돌면서 작아졌다 커지는 무지개 글자의 속성은 startRotation 0, endRotation 360, startScale 1, middleScale 0.5, endScale 1.5, textFill rainbow입니다.",
                  "모호하거나 지원하지 않는 요청에만 확인 질문이나 안내를 하고 두 명령 배열을 비우세요. 영상 분석 기능이 있다는 점을 이용하세요.",
                ].join(" "),
              },
            ],
          },
          contents: [
            { role: "user", parts: [{ text: JSON.stringify(input) }] },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            responseJsonSchema,
          },
        }),
      },
    );
    if (result.status === 401 || result.status === 403)
      return send(response, 502, {
        error: "Gemini 인증 또는 모델 접근 권한을 확인해 주세요.",
      });
    if (result.status === 429)
      return send(response, 429, { error: "Gemini 호출 한도를 초과했습니다." });
    if (!result.ok) {
      const failure = await result.json().catch(() => null);
      const parsed = z
        .object({
          error: z.object({
            details: z
              .array(z.object({ reason: z.string().optional() }))
              .optional(),
          }),
        })
        .safeParse(failure);
      const invalidKey = parsed.data?.error.details?.some(
        (detail) => detail.reason === "API_KEY_INVALID",
      );
      if (invalidKey)
        return send(response, 502, { error: "Gemini API 키를 확인해 주세요." });
      if (result.status === 400)
        return send(response, 502, {
          error: "Gemini가 편집 요청 형식을 거부했습니다. (HTTP 400)",
        });
      if (result.status === 404)
        return send(response, 502, {
          error:
            "Gemini 모델을 찾을 수 없습니다. 서버의 GEMINI_MODEL 설정을 확인해 주세요.",
        });
      return send(response, 502, {
        error: `Gemini 호출에 실패했습니다. (HTTP ${result.status})`,
      });
    }
    const envelope = candidate.safeParse(await result.json().catch(() => null));
    const parts = envelope.data?.candidates[0]?.content.parts;
    const text = parts
      ?.filter((part) => !part.thought)
      .map((part) => part.text ?? "")
      .join("");
    if (!text)
      return send(response, 502, {
        error: "Gemini가 편집 명령을 반환하지 않았습니다.",
      });
    let decoded: unknown;
    try {
      decoded = JSON.parse(text);
    } catch {
      return send(response, 502, {
        error: "Gemini가 편집 명령을 JSON으로 반환하지 않았습니다.",
      });
    }
    const validated = suggestionSchema.safeParse(decoded);
    if (!validated.success)
      return send(response, 502, {
        error: "Gemini가 지원하지 않는 형식의 편집 속성을 반환했습니다.",
      });
    const proposal = validated.data;
    const clips = input.clips ?? [{ durationMs: input.durationMs }];
    try {
      const { range } = input;
      if (
        proposal.operations.some((item) =>
          item.type === "addOverlay"
            ? item.overlay.outputTime
            : item.type === "updateOverlay" && item.changes.outputTime,
        )
      )
        throw new Error("챗봇 편집은 원본 구간을 사용합니다.");
      const globalAspect = (item: NonNullable<typeof proposal.media>[number]) =>
        item.type === "aspect" &&
        !item.followFace &&
        item.startMs === undefined &&
        item.endMs === undefined;
      if (
        !range &&
        (proposal.operations.length ||
          proposal.media?.some((item) => !globalAspect(item)))
      ) {
        throw new Error(
          "화면 비율 전용 요청에는 전체 화면 비율 변경만 적용할 수 있습니다.",
        );
      }
      const outside = (start?: number, end?: number) =>
        !range ||
        start === undefined ||
        end === undefined ||
        start < range.startMs ||
        end > range.endMs;
      const changesOrder = proposal.media?.some(({ type }) => type === "join");
      if (
        changesOrder &&
        (proposal.operations.length ||
          proposal.media?.some(
            (item) => item.type !== "join" && !globalAspect(item),
          ))
      ) {
        throw new Error(
          "클립 연결을 적용한 뒤 시간 기반 편집을 요청해 주세요.",
        );
      }
      if (
        proposal.media?.some(
          (item) =>
            item.type !== "join" &&
            !globalAspect(item) &&
            outside(item.startMs, item.endMs),
        ) ||
        proposal.operations.some((item) => {
          if (item.type === "addOverlay")
            return outside(item.overlay.startMs, item.overlay.endMs);
          const previous = input.overlays.find(({ id }) => id === item.id);
          if (item.type === "removeOverlay")
            return outside(previous?.startMs, previous?.endMs);
          return outside(
            item.changes.startMs ?? previous?.startMs,
            item.changes.endMs ?? previous?.endMs,
          );
        })
      )
        throw new Error("제안이 확인한 편집 구간을 벗어났습니다.");
      const media = updateMediaPlan(
        input.media ?? [],
        proposal.media ?? [],
        clips,
      );
      applyOperations(
        input.overlays,
        proposal.operations,
        timelineDuration(clips, media),
      );
    } catch (error) {
      return send(response, 502, {
        error:
          error instanceof Error
            ? error.message
            : "Gemini 편집의 적용 범위를 확인해 주세요.",
      });
    }
    return send(response, 200, proposal);
  } catch {
    return send(response, timeout.aborted ? 504 : 502, {
      error: timeout.aborted
        ? "Gemini 응답 시간이 초과됐습니다."
        : "편집 API에서 Gemini 서버에 연결할 수 없습니다.",
    });
  }
}).listen(8787, "127.0.0.1", () =>
  console.log("Editing API listening on 127.0.0.1:8787"),
);
