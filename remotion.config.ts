import { Config } from "@remotion/cli/config";

// Studio sends its Remotion environment to its browser client.
Config.setDotEnvLocation(".env.example");
Config.setDoubleClickAction("open-in-editor");
Config.setDefaultEditor("vscode");
