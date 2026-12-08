import { z } from "zod";

const roomPrefix = "hams-remotion.chat-room.v1:";
const message = z.object({
  role: z.enum(["user", "assistant"]),
  text: z.string(),
});
const savedRoom = z.object({
  id: z.string().uuid(),
  videoKey: z.string().optional(),
  lastActive: z.number(),
  messages: z.array(message),
  draft: z.string(),
});

export type Context = z.infer<typeof message>;
export type SavedRoom = z.infer<typeof savedRoom>;

export function chatVideoKey(file: File) {
  return JSON.stringify([file.name, file.size, file.lastModified]);
}

export function loadRooms(): SavedRoom[] {
  const rooms: SavedRoom[] = [];
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!key?.startsWith(roomPrefix)) continue;
      try {
        const record = savedRoom.safeParse(
          JSON.parse(localStorage.getItem(key) ?? "null"),
        );
        if (record.success && key === roomPrefix + record.data.id)
          rooms.push(record.data);
      } catch {
        // An unreadable room does not prevent recovery of the other conversations.
      }
    }
  } catch {
    // Browser storage may be unavailable.
  }
  return rooms.sort((first, second) => second.lastActive - first.lastActive);
}

export function saveRoom({
  id,
  videoKey,
  lastActive,
  messages,
  draft,
}: SavedRoom) {
  try {
    localStorage.setItem(
      roomPrefix + id,
      JSON.stringify({
        id,
        videoKey,
        lastActive,
        draft,
        messages: messages.map(({ role, text }) => ({ role, text })),
      }),
    );
  } catch {
    // Keep the active conversation available in memory if the browser refuses a write.
  }
}
