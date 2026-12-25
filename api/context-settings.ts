// Vercel Function: the owner's settings for /context.
// Auth: every request needs `Authorization: Bearer $NOTES_TOKEN`.
import { handleOwner } from "../server/context/ownerHandler.js";

export default { fetch: handleOwner };
