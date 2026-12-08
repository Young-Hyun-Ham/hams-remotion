import { staticFile } from "remotion";

export const emojiAssetUrl = (asset: string) => staticFile(`emoji/${asset}`);
