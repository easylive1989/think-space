import { request } from "node:http";

export interface Answer { status: number; location: string | null; cookies: string[]; body: string }

/** a browser: each host name has its own cookies; localhost and *.localhost go to the server, anything else is out there */
export function browser(port: number) {
  const jar = new Map<string, Map<string, string>>();
  const cookiesOf = (host: string) => jar.get(host) ?? jar.set(host, new Map()).get(host)!;
  const send = (url: URL, method = "GET", headers: Record<string, string> = {}, body?: string | Buffer) => new Promise<Answer>((done, fail) => {
    const ours = url.hostname === "localhost" || url.hostname.endsWith(".localhost");
    const cookie = [...cookiesOf(url.hostname)].map(([k, v]) => `${k}=${v}`).join("; ");
    const req = request({
      host: "127.0.0.1", port: ours ? port : Number(url.port), path: `${url.pathname}${url.search}`, method,
      headers: { ...headers, host: url.host, ...(cookie ? { cookie } : {}) },
    }, (res) => {
      let text = "";
      res.on("data", (d) => { text += d; });
      res.on("end", () => {
        const set = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
        for (const c of set) {
          const [pair] = c.split(";");
          const [name, value] = pair!.split("=");
          if (/max-age=0|expires=thu, 01 jan 1970/i.test(c) || value === "") cookiesOf(url.hostname).delete(name!);
          else cookiesOf(url.hostname).set(name!, value!);
        }
        done({ status: res.statusCode!, location: res.headers.location ?? null, cookies: set, body: text });
      });
    });
    req.on("error", fail);
    req.end(body);
  });
  return {
    send,
    /** the cookie this browser has for the host */
    cookie: (host: string, name: string) => cookiesOf(host).get(name),
    /** goes to the address and follows redirects; the last answer, and the address it came from */
    async go(start: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
      let url = new URL(start);
      let answer = await send(url, init.method, init.headers, init.body);
      for (let hops = 0; answer.location && hops < 10; hops++) {
        url = new URL(answer.location, url);
        answer = await send(url);
      }
      return { ...answer, url };
    },
    me: async (host: string) => JSON.parse((await send(new URL(`http://${host}:${port}/api/auth/me`))).body).owner as boolean,
  };
}
