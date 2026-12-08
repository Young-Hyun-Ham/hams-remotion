import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { aspectIntent, validEditRange, type EditRange } from "../edits";
import type { Preview } from "../../App";
import {
  loadRooms,
  saveRoom,
  type Context,
  type SavedRoom,
} from "./chat-storage";
import { chatbotThemes } from "./theme-presets";
import "./chat.css";

type Theme = keyof typeof chatbotThemes;
type Message = Context & { proposal?: Preview };
type RangeDraft = { start: string; end: string; session: Props["session"] };
type Room = Omit<SavedRoom, "messages"> & {
  messages: Message[];
  error?: string;
  range?: RangeDraft;
};
type Props = {
  studio?: boolean;
  ready: boolean;
  videoKey?: string;
  duration: number;
  defaultEnd: number;
  suggest: (
    prompt: string,
    range: EditRange | undefined,
    history: Context[],
    signal: AbortSignal,
    onAnalysis: () => void,
  ) => Promise<{ text: string; proposal?: Preview }>;
  show: (proposal: Preview) => boolean;
  apply: (proposal: Preview) => void;
  cancel: () => void;
  session?: Preview["session"];
  preview?: Preview;
};

const themeKey = "hams-remotion.chat-theme";
function savedTheme(): Theme {
  try {
    const value = localStorage.getItem(themeKey);
    if (value && Object.hasOwn(chatbotThemes, value)) return value as Theme;
  } catch {
    /* Storage can be disabled by the browser. */
  }
  return "orange";
}

export function Chat({
  studio,
  ready,
  videoKey,
  duration,
  defaultEnd,
  suggest,
  show,
  apply,
  cancel,
  session,
  preview,
}: Props) {
  const themeLabel = studio ? "채팅 테마" : "채팅 강조색";
  const [rooms, setRooms] = useState<Room[]>(loadRooms);
  const [active, setActive] = useState<string>();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [history, setHistory] = useState(() => window.innerWidth > 600);
  const [theme, setTheme] = useState(savedTheme);
  const [trial, setTrial] = useState<Theme>();
  const [pending, setPending] = useState<string>();
  const [analyzing, setAnalyzing] = useState(false);
  const launcher = useRef<HTMLButtonElement>(null);
  const menuFirst = useRef<HTMLButtonElement>(null);
  const settings = useRef<HTMLButtonElement>(null);
  const themeOptions = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController>(null);
  const stored = useRef(rooms);
  const visibleRooms = rooms.filter(
    (entry) => !videoKey || !entry.videoKey || entry.videoKey === videoKey,
  );
  const room = visibleRooms.find((entry) => entry.id === active);
  const palette = trial ?? theme;
  const [accent, canvas, surface, ink] = chatbotThemes[palette];
  const settingsOpen = Boolean(trial);

  useEffect(() => {
    const previous = new Set(stored.current);
    for (const entry of rooms) {
      if (!previous.has(entry)) saveRoom(entry);
    }
    stored.current = rooms;
  }, [rooms]);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (menu) menuFirst.current?.focus();
  }, [menu]);
  useEffect(() => {
    if (open && active) input.current?.focus();
  }, [open, active]);
  useEffect(() => {
    if (settingsOpen)
      themeOptions.current
        ?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
        ?.focus();
  }, [settingsOpen]);
  useEffect(() => {
    const field = input.current;
    if (field) {
      field.style.height = "auto";
      field.style.height = field.scrollHeight + 2 + "px";
    }
  }, [room?.draft, open]);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [room?.messages, pending, open]);

  function closeMenu() {
    setMenu(false);
    launcher.current?.focus();
  }

  function closeSettings() {
    setTrial(undefined);
    settings.current?.focus();
  }

  function close() {
    setTrial(undefined);
    setOpen(false);
    launcher.current?.focus();
  }

  function openRoom(id: string) {
    const lastActive = Date.now();
    setActive(id);
    setRooms((entries) => {
      const entry = entries.find((item) => item.id === id);
      return entry
        ? [
            { ...entry, lastActive },
            ...entries.filter((item) => item.id !== id),
          ]
        : entries;
    });
    setMenu(false);
    setOpen(true);
  }

  function newRoom() {
    const id = crypto.randomUUID();
    setRooms((entries) => [
      { id, videoKey, lastActive: Date.now(), messages: [], draft: "" },
      ...entries,
    ]);
    openRoom(id);
  }

  function changeRoom(id: string, change: (entry: Room) => Room) {
    setRooms((entries) =>
      entries.map((entry) => (entry.id === id ? change(entry) : entry)),
    );
  }

  async function send(confirm = false) {
    const prompt = room?.draft.trim();
    if (!room || !prompt || request.current || !ready) return;
    const id = room.id;
    const pairs = [
      ...prompt.matchAll(
        /(-?\d+(?:\.\d+)?)\s*(ms|초)\s*부터\s*(-?\d+(?:\.\d+)?)\s*(ms|초)\s*까지/gu,
      ),
    ];
    const starts = [
      ...prompt.matchAll(/시작\s*[:=]?\s*(-?\d+(?:\.\d+)?)\s*ms/giu),
    ];
    const ends = [
      ...prompt.matchAll(/종료\s*[:=]?\s*(-?\d+(?:\.\d+)?)\s*ms/giu),
    ];
    const parsed = { start: "", end: "", session };
    if (pairs.length === 1 && !starts.length && !ends.length) {
      const [, start, startUnit, end, endUnit] = pairs[0];
      parsed.start = String(Number(start) * (startUnit === "초" ? 1000 : 1));
      parsed.end = String(Number(end) * (endUnit === "초" ? 1000 : 1));
    } else if (!pairs.length && starts.length <= 1 && ends.length <= 1) {
      parsed.start = starts[0]?.[1] ?? "";
      parsed.end = ends[0]?.[1] ?? "";
    }
    const intent = aspectIntent(prompt);
    const stale = confirm && room.range?.session !== session;
    const fields = confirm && room.range ? { ...room.range, session } : parsed;
    const range =
      intent === "aspectOnly"
        ? undefined
        : {
            startMs: Number(fields.start),
            endMs: fields.end === "" ? defaultEnd : Number(fields.end),
          };
    if (
      range &&
      (stale ||
        fields.start === "" ||
        !validEditRange(range, duration) ||
        (!confirm && (fields.end === "" || intent === "mixed")))
    ) {
      const error = stale
        ? "편집 상태가 변경됐습니다. 최신 영상의 구간을 다시 확인해 주세요."
        : confirm
          ? "현재 영상의 유효한 편집 구간을 입력해 주세요."
          : undefined;
      changeRoom(id, (entry) => ({ ...entry, range: fields, error }));
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setPending(id);
    changeRoom(id, (entry) => ({ ...entry, videoKey, error: undefined }));
    try {
      const context = room.messages
        .slice(-8)
        .map(({ role, text }) => ({ role, text }));
      const response = await suggest(
        prompt,
        range,
        context,
        controller.signal,
        () => setAnalyzing(true),
      );
      changeRoom(id, (entry) => ({
        ...entry,
        draft: "",
        range: undefined,
        messages: [
          ...entry.messages,
          { role: "user", text: prompt },
          { role: "assistant", ...response },
        ],
      }));
    } catch (error) {
      if (!controller.signal.aborted)
        changeRoom(id, (entry) => ({
          ...entry,
          range: range ? fields : undefined,
          error:
            error instanceof Error
              ? error.message
              : "제안을 가져오지 못했습니다.",
        }));
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(undefined);
        setAnalyzing(false);
      }
    }
  }

  return createPortal(
    <div
      className="video-chat"
      data-chatbot-theme={palette}
      style={
        {
          "--chatbot-accent": accent,
          "--chatbot-canvas": canvas,
          "--chatbot-surface": surface,
          "--chatbot-ink": ink,
        } as CSSProperties
      }
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        if (menu) closeMenu();
        else if (trial) closeSettings();
        else if (open) close();
      }}
    >
      <button
        className="video-chat-launcher"
        aria-label="채팅 메뉴"
        aria-expanded={menu}
        ref={launcher}
        onClick={() => setMenu(!menu)}
      >
        +
      </button>
      {menu && (
        <>
          <button
            className="video-chat-dismiss"
            aria-label="채팅 메뉴 닫기"
            tabIndex={-1}
            onClick={closeMenu}
          />
          <div className="video-chat-menu" role="group" aria-label="채팅 메뉴">
            <button ref={menuFirst} onClick={newRoom}>
              새 채팅
            </button>
            {visibleRooms[0] && (
              <button onClick={() => openRoom(visibleRooms[0].id)}>
                최근 대화
              </button>
            )}
          </div>
        </>
      )}
      {open && room && (
        <section
          className="video-chat-popup"
          role="dialog"
          aria-label="동영상 편집 채팅"
        >
          {history && (
            <aside className="video-chat-history" aria-label="대화 이력">
              <div>
                <strong>대화 이력</strong>
                <button onClick={newRoom}>새 채팅</button>
              </div>
              {visibleRooms.map((entry) => (
                <button
                  key={entry.id}
                  aria-current={entry.id === room.id}
                  onClick={() => openRoom(entry.id)}
                >
                  {entry.messages[0]?.text ?? "새 채팅"}
                </button>
              ))}
            </aside>
          )}
          <div className="video-chat-main">
            <header>
              <button
                aria-label="대화 이력"
                aria-expanded={history}
                onClick={() => setHistory(!history)}
              >
                ☰
              </button>
              <strong>동영상 편집 채팅</strong>
              <button
                ref={settings}
                aria-label="채팅 설정"
                onClick={() => setTrial(theme)}
              >
                ⚙
              </button>
              <button aria-label="채팅방 닫기" onClick={close}>
                ×
              </button>
            </header>
            <div className="video-chat-log" role="log" ref={log}>
              {!room.messages.length && (
                <p>
                  {ready
                    ? "영상에 어떤 편집을 적용할까요?"
                    : "편집할 영상 파일을 먼저 선택해 주세요."}
                </p>
              )}
              {room.messages.map(({ role, text, proposal }, index) => (
                <article key={index} className={role}>
                  <div className="video-chat-bubble">{text}</div>
                  {proposal && proposal.session === session && (
                    <div className="actions">
                      <button
                        disabled={Boolean(preview)}
                        onClick={() => {
                          if (show(proposal)) close();
                        }}
                      >
                        미리보기
                      </button>
                      {preview && preview !== proposal && (
                        <p>현재 미리보기를 먼저 적용하거나 취소하세요.</p>
                      )}
                      {preview === proposal && (
                        <>
                          <button onClick={() => apply(proposal)}>적용</button>
                          <button onClick={cancel}>취소</button>
                        </>
                      )}
                    </div>
                  )}
                </article>
              ))}
              {pending === room.id && (
                <div role="status">
                  <p>
                    {analyzing
                      ? "편집에 필요한 영상 또는 음성을 분석하는 중입니다."
                      : "편집 제안을 만드는 중입니다."}
                  </p>
                  <button onClick={() => request.current?.abort()}>
                    요청 취소
                  </button>
                </div>
              )}
              {room.error && <p role="alert">{room.error}</p>}
            </div>
            {room.range && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void send(true);
                }}
              >
                <fieldset disabled={Boolean(pending)}>
                  <legend>편집 구간 확인</legend>
                  {(["start", "end"] as const).map((key) => (
                    <label key={key}>
                      {key === "start" ? "시작 (ms)" : "종료 (ms)"}
                      <input
                        type="number"
                        required={key === "start"}
                        min={0}
                        max={duration}
                        value={room.range?.[key] ?? ""}
                        placeholder={
                          key === "end" ? String(defaultEnd) : undefined
                        }
                        ref={(field) => {
                          if (field && key === "start" && !field.value)
                            field.focus();
                        }}
                        onChange={(event) => {
                          const value = event.currentTarget.value;
                          changeRoom(room.id, (entry) =>
                            entry.range
                              ? {
                                  ...entry,
                                  range: { ...entry.range, [key]: value },
                                  error: undefined,
                                }
                              : entry,
                          );
                        }}
                      />
                    </label>
                  ))}
                  <small>
                    종료를 비우면 현재 원본 구간의 끝 {defaultEnd}ms를
                    사용합니다.
                  </small>
                  <button type="submit">확인 후 전송</button>
                  <button
                    type="button"
                    onClick={() =>
                      changeRoom(room.id, (entry) => ({
                        ...entry,
                        range: undefined,
                        error: undefined,
                      }))
                    }
                  >
                    취소
                  </button>
                </fieldset>
              </form>
            )}
            {!room.range && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void send();
                }}
              >
                <textarea
                  ref={input}
                  rows={1}
                  maxLength={2000}
                  placeholder="메시지를 입력하세요"
                  aria-label="편집 요청"
                  value={room.draft}
                  readOnly={pending === room.id}
                  onChange={(event) => {
                    const draft = event.currentTarget.value;
                    changeRoom(room.id, (entry) => ({ ...entry, draft }));
                  }}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing &&
                      event.keyCode !== 229
                    ) {
                      event.preventDefault();
                      void send();
                    }
                  }}
                />
                <button
                  type="submit"
                  disabled={!ready || Boolean(pending) || !room.draft.trim()}
                >
                  전송
                </button>
              </form>
            )}
            {trial && (
              <div
                className="video-chat-settings"
                ref={themeOptions}
                role="group"
                aria-label={themeLabel}
              >
                <h3>{themeLabel}</h3>
                <div className="video-chat-colors">
                  {(Object.keys(chatbotThemes) as Theme[]).map((key) => (
                    <button
                      key={key}
                      aria-pressed={trial === key}
                      onClick={() => setTrial(key)}
                    >
                      <span style={{ background: chatbotThemes[key][0] }} />
                      {key}
                    </button>
                  ))}
                </div>
                <div className="actions">
                  <button onClick={closeSettings}>취소</button>
                  <button
                    onClick={() => {
                      setTheme(trial);
                      try {
                        localStorage.setItem(themeKey, trial);
                      } catch {
                        /* Keep the theme for this session. */
                      }
                      closeSettings();
                    }}
                  >
                    저장
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}
    </div>,
    document.body,
  );
}
