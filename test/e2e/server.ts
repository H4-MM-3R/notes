import { build, preview } from "vite";

const PORT = 4319;
export const URL = `http://127.0.0.1:${PORT}`;

/** Build the app and serve it for the duration of the test run. */
export default async function start(): Promise<() => Promise<void>> {
  await build({ logLevel: "error" });
  const server = await preview({ logLevel: "error", preview: { host: "127.0.0.1", port: PORT, strictPort: true } });
  return () => server.close();
}
