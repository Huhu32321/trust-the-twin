/** One tiny text call to the configured provider, to check the key / account works. */
import "dotenv/config";
import { chat } from "../core/llm/chat.ts";
import { directTransport } from "../core/replay/node.ts";
const r = await chat(directTransport(), { messages: [{ role: "user", content: "Reply with the word ok." }], maxTokens: 5 });
console.log(r.error ? `ERROR ${r.error.code}: ${r.error.message.slice(0, 200)}` : `ok: ${r.text} (${r.model})`);
