import { z } from "zod";
import { boxSchema, captionSchema } from "../src/editor/timeline.ts";

const index = z.number().int().min(0).max(7);
const analysisRequest = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("captions"),
    durationMs: z.number().int().positive().max(30_000),
    language: z.string().max(40).optional(),
    audio: z.string().min(60).max(1_400_000),
  }),
  z.strictObject({
    type: z.literal("plates"),
    images: z.array(z.string().min(60).max(250_000)).min(1).max(8),
  }),
]);
const captionResponse = z.object({ captions: z.array(captionSchema).max(80) });
const plateResponse = z.object({
  frames: z
    .array(z.object({ index, boxes: z.array(boxSchema).max(20) }))
    .max(8),
});
const int = { type: "integer" };
const list = (items: object) => ({ type: "array", items });
const object = (properties: object) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
});

export async function analyzeMedia(
  body: unknown,
  key: string,
  model: string,
  signal: AbortSignal,
) {
  const job = analysisRequest.parse(body);
  const audio = job.type === "captions";
  const prompt = audio
    ? "Transcribe the provided audio into concise subtitle cues. Use " +
      (job.language || "the spoken language") +
      ". If a translation is requested, translate accurately. Times are integer milliseconds relative to this audio, with endMs <= " +
      job.durationMs +
      ". Omit silence and do not invent speech."
    : "Detect visible vehicle registration plates. Do not read plate characters. Return one frames entry for every numbered image. " +
      "Each box is [ymin,xmin,ymax,xmax], normalized from 0–1000. A frame without visible plates must have an empty boxes array.";
  const parts: object[] = [{ text: prompt }];
  if (audio) {
    parts.push({ inlineData: { mimeType: "audio/wav", data: job.audio } });
  } else {
    job.images.forEach((data, frame) =>
      parts.push(
        { text: "Image index " + frame },
        { inlineData: { mimeType: "image/jpeg", data } },
      ),
    );
  }

  const schema = audio
    ? object({
        captions: list(
          object({ startMs: int, endMs: int, text: { type: "string" } }),
        ),
      })
    : object({ frames: list(object({ index: int, boxes: list(list(int)) })) });
  const response = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(model) +
      ":generateContent",
    {
      method: "POST",
      signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: {
          responseMimeType: "application/json",
          responseJsonSchema: schema,
        },
      }),
    },
  );
  if (!response.ok)
    throw new Error(
      "Gemini 미디어 분석에 실패했습니다. (HTTP " + response.status + ")",
    );
  const output = z
    .object({
      candidates: z.array(
        z.object({
          content: z.object({
            parts: z.array(
              z.object({
                thought: z.boolean().optional(),
                text: z.string().optional(),
              }),
            ),
          }),
        }),
      ),
    })
    .parse(await response.json());
  const text = output?.candidates?.[0]?.content?.parts
    ?.filter((part: { thought?: boolean }) => !part.thought)
    .map((part: { text?: string }) => part.text ?? "")
    .join("");
  const result: unknown = JSON.parse(text);
  if (audio) {
    const { captions } = captionResponse.parse(result);
    return {
      captions: captions.filter(
        (cue) => cue.startMs < cue.endMs && cue.endMs <= job.durationMs,
      ),
    };
  }
  const { frames } = plateResponse.parse(result);
  if (
    new Set(frames.map((item) => item.index)).size !== job.images.length ||
    frames.length !== job.images.length ||
    frames.some((item) => item.index >= job.images.length)
  ) {
    throw new Error(
      "Gemini가 일부 프레임의 번호판 분석을 반환하지 않았습니다.",
    );
  }
  return {
    frames: frames.map((item) => ({
      index: item.index,
      boxes: item.boxes
        .filter(([y1, x1, y2, x2]) => y1 < y2 && x1 < x2)
        .sort((a, b) => a[1] - b[1]),
    })),
  };
}
