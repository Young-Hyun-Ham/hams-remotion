import { useEffect, useState, type ReactNode } from "react";
import { emojiAssetUrl } from "./emoji-asset-url";
import type { EmojiPart } from "./edits";

type Pack = {
  name: string;
  thumbnail: string;
  images: { name: string; asset: string }[];
};
const storageKey = "hams-remotion.emoji-packs.v1";
let rememberedPacks: string[] = [];

function loadAdded(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (Array.isArray(value)) return value.filter((name): name is string => typeof name === "string");
  } catch {
    // Use the current session's selections when storage is unavailable.
  }
  return rememberedPacks;
}

export function EmojiPacks({ children, selected, select }: {
  children: ReactNode; selected?: string; select: (part: EmojiPart) => void;
}) {
  const [packs, setPacks] = useState<Pack[]>();
  const [failed, setFailed] = useState(false);
  const [added, setAdded] = useState(loadAdded);
  const [active, setActive] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    fetch(emojiAssetUrl("catalog.json"), { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("이모티콘 목록을 불러올 수 없습니다.");
        const result: Pack[] = await response.json();
        if (!controller.signal.aborted) setPacks(result);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []);

  function addPack(name: string) {
    const next = added.includes(name) ? added : [...added, name];
    setAdded(next);
    rememberedPacks = next;
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // The pack can still be used for the current session.
    }
    setActive(name);
  }

  const installed = packs?.filter(({ name }) => added.includes(name)) ?? [];
  const pack = installed.find(({ name }) => name === active);

  return <>
    <div className="web-emoji-pack-tabs" role="group" aria-label="이모티콘 팩">
      <button type="button" aria-pressed={!pack} onClick={() => setActive(undefined)}>홈</button>
      {installed.map(({ name }) => <button key={name} type="button"
        aria-pressed={pack?.name === name} onClick={() => setActive(name)}>{name}</button>)}
    </div>
    {pack ? <div className="web-emoji-pack-grid" role="group" aria-label={`${pack.name} 이모티콘`}>
      {pack.images.map(({ asset, name }) => <button key={asset} type="button" aria-label={name}
        title={name} aria-pressed={selected === asset} onClick={() => select({ asset, value: name.slice(0, 200) })}>
        <img src={emojiAssetUrl(asset)} alt="" />
      </button>)}
    </div> : <>
      {failed && <p role="status">이모티콘 팩을 불러올 수 없습니다.</p>}
      {!failed && !packs && <p role="status">이모티콘 팩을 불러오는 중입니다.</p>}
      {packs?.length === 0 && <p>추가할 이모티콘 팩이 없습니다.</p>}
      <div className="web-emoji-pack-grid">
        {packs?.map(({ name, thumbnail }) => <div key={name} className="web-emoji-pack-card">
          <img src={emojiAssetUrl(thumbnail)} alt="" />
          <span title={name}>{name}</span>
          <button type="button" aria-label={`${name} ${added.includes(name) ? "열기" : "추가"}`}
            onClick={() => addPack(name)}>{added.includes(name) ? "열기" : "추가"}</button>
        </div>)}
      </div>
      {children}
    </>}
  </>;
}
