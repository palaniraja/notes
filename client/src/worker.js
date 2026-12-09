import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { Store } from "./database.js";
let store;
let queue = Promise.resolve();
self.onmessage = ({ data: { id, method, args } }) => {
  queue = queue.then(async () => {
    try {
      let result;
      if (method === "init") {
        const sqlite = await sqlite3InitModule({
          locateFile: (name) => new URL(name, self.location.href).href,
        });
        const pool = await sqlite.installOpfsSAHPoolVfs({
          name: "sticky",
          initialCapacity: 8,
        });
        store = new Store(new pool.OpfsSAHPoolDb("/notes.sqlite3"));
        result = store.stats();
      } else {
        if (
          !store ||
          typeof store[method] !== "function" ||
          ["transaction", "all", "run", "constructor"].includes(method)
        )
          throw Error("Unknown database operation.");
        result =
          method === "setting"
            ? store.setting(args.key, args.value)
            : store[method](args);
      }
      self.postMessage({ id, result });
    } catch (error) {
      self.postMessage({ id, error: error.message });
    }
  });
};
