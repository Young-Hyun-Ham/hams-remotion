import { useEffect, useId, useState } from "react";

const storageKey = "hams-remotion.site-theme";
const systemQuery = "(prefers-color-scheme: dark)";
const themes = { light: "라이트", dark: "다크" } as const;
type Theme = keyof typeof themes;

function parseTheme(value: string | null | undefined): Theme | undefined {
  if (value === "light" || value === "dark") return value;
}

function applyTheme(theme: Theme | undefined) {
  if (theme) document.documentElement.dataset.siteTheme = theme;
  else delete document.documentElement.dataset.siteTheme;
}

export function ThemeControl() {
  const name = useId();
  const [choice, setChoice] = useState(() =>
    parseTheme(document.documentElement.dataset.siteTheme),
  );
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia?.(systemQuery)?.matches ?? false,
  );
  const active = choice ?? (systemDark ? "dark" : "light");

  useEffect(() => {
    const system = window.matchMedia?.(systemQuery);
    const syncSystem = () => setSystemDark(system?.matches ?? false);
    const syncStorage = (event: StorageEvent) => {
      if (event.key !== storageKey && event.key !== null) return;
      try {
        if (event.storageArea !== window.localStorage) return;
        const theme = parseTheme(window.localStorage.getItem(storageKey));
        applyTheme(theme);
        setChoice(theme);
      } catch {
        // Keep the current document's choice if storage is unavailable.
      }
    };
    syncSystem();
    system?.addEventListener("change", syncSystem);
    window.addEventListener("storage", syncStorage);
    return () => {
      system?.removeEventListener("change", syncSystem);
      window.removeEventListener("storage", syncStorage);
    };
  }, []);

  function select(theme: Theme) {
    applyTheme(theme);
    setChoice(theme);
    try {
      localStorage.setItem(storageKey, theme);
    } catch {
      // The selection still applies to the current document.
    }
  }

  return (
    <fieldset className="site-theme-control">
      <legend>화면 테마</legend>
      {(Object.keys(themes) as Theme[]).map((theme) => (
        <label key={theme}>
          <input
            type="radio"
            name={name}
            checked={active === theme}
            onClick={() => {
              if (!choice && active === theme) select(theme);
            }}
            onChange={() => select(theme)}
          />
          {themes[theme]}
        </label>
      ))}
    </fieldset>
  );
}
