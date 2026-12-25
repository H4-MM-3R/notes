// Vercel Function behind /context (see vercel.json): read-only context for an assistant.
import { handleContext } from "../server/context/handler.js";

export default { fetch: handleContext };
