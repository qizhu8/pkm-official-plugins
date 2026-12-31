def sub(p,a,b,n=1):
    s=open(p).read(); assert s.count(a)>=1,(p,a[:90]); open(p,"w").write(s.replace(a,b,n))
p="src/picture.ts"
sub(p,'''      const all = tools.pen || tools.sizes?.length || tools.fill ? (await task.elements()).filter(n => n.name && n.at) : [];
      const find = (name: string) => { const n = all.find(e => e.name.trim().toLowerCase() === name.trim().toLowerCase());''','''      const named = async () => tools.pen || tools.sizes?.length || tools.fill ? (await task.elements()).filter(n => n.name && n.at) : [];
      let all = await named();
      const there = (name: string) => all.find(e => e.name.trim().toLowerCase() === name.trim().toLowerCase()), at = tools.pen ? there(tools.pen) : undefined;
      // How thick it draws is often shown only while a pen is chosen, and the bucket was used last.
      if (at?.at && (tools.sizes ?? []).some(s => !there(s))) {
        const r = await link.request<{ status: string }>("act", { actions: [{ type: "click", x: at.at.x, y: at.at.y, space: "screen", verify: { name: at.name, role: at.role } }], speed: "fast" }, 20_000).catch(() => null);
        if (r?.status === "completed") { await new Promise(done => setTimeout(done, 250)); all = await named(); }
      }
      // A manual may know more than this window shows now.
      if (wish.manual) { if (tools.sizes) tools.sizes = tools.sizes.filter(there); if (tools.fill && !there(tools.fill)) delete tools.fill; }
      const find = (name: string) => { const n = there(name);''')
import re
s=open(p).read()
s=re.sub(r"(export interface Wish \{)",r"\1 /** Its tools are what the manual says, not what somebody sees now. */ manual?: true;",s,1)
s=s.replace("sizes: sizes.length ? sizes","sizes: sizes.length ? sizes")
open(p,"w").write(s)
p="src/enough.ts"
sub(p,'''/** A bucket takes the pointer: without the name of a pen there is no way back from it. */
export const hasOf = (t: Tools, ways: readonly Way[], drawn = false) => ({ mark: !!t.pen || drawn && !ways.includes("outlines"), thickness''','''export const hasOf = (t: Tools, drawn = false) => ({ mark: !!t.pen || drawn, thickness''')
sub(p,'''export function abilities(ways: readonly Way[], has''','''export function abilities(way: Way, has''')
sub(p,'''ways.includes("outlines") ? [{''','''way === "outlines" ? [{''')
sub(p,'''these ways of drawing''','''this way of drawing''')
sub(p,'''  async draw(m: Manual, ways: readonly Way[], from = Date.now()): Promise<Got> {''','''  private found: ReturnType<typeof readTools> | null = null;
  private asked = new Set<string>();
  private readonly tools: Tools = {};
  /** `named`: a bucket is needed for this or for what comes after it. That takes the pointer, and without the name of a pen there is no way back from it. */
  async draw(m: Manual, way: Way, named = false, from = Date.now()): Promise<Got> {''')
sub(p,'''tools = toolsOf(m), learned: string[] = [], missing = abilities(ways, hasOf(tools, ways, m.functions.some(f => f.role === "draw" && f.state === "proven")));''','''tools = Object.assign(this.tools, { ...toolsOf(m), ...this.tools }), learned: string[] = [], missing = abilities(way, hasOf(tools, !named && m.functions.some(f => f.role === "draw" && f.state === "proven")));''')
sub(p,'''    let manual = m, found: ReturnType<typeof readTools> | null = null, asked = new Set<string>(), n = 0;''','''    let manual = m, n = 0;''')
sub(p,'''note("enough", { tools, learned''','''note("enough", { way, tools: { ...tools }, learned''')
sub(p,'''return { tools, manual, learned, seconds, ...more }''','''return { tools: { ...tools }, manual, learned, seconds, ...more }''')
sub(p,'''    const named = (t: Thing) =>''','''    const words = (t: Thing) =>''')
s=open(p).read()
s=s.replace("stage.things.map(named)","stage.things.map(words)").replace("asked.has(named(t))","this.asked.has(words(t))").replace("asked = new Set(stage","this.asked = new Set(stage").replace("return found ??=","return this.found ??=").replace("if (found && !found.sizes.length)","if (this.found && !this.found.sizes.length)").replace("if (more.length) found = null;","if (more.length) this.found = null;").replace('!ways.includes("outlines") && await','!named && await')
open(p,"w").write(s)
p="src/loop.ts"
sub(p,'const ALL_WAYS = [...WAYS].reverse();','const ALL_WAYS: readonly Way[] = ["sketch", "dots", "outlines"];')
s=open(p).read()
a=s.index("    let got = await enough.draw(this.m, this.ways);"); b=s.index("  /** For the page: the picture and what became")
s=s[:a]+'''    const { trail } = this.task, w = words(this.lang), { ways, original } = this.w, all = this.ways, one = all.length === 1, bucket = all.includes("outlines"), how = { how: "action" as const, name: w.picture.action, ref: { automation: "draw_picture", app: this.m.app } };
    let got = await enough.draw(this.m, all[0], bucket), good = 0, sizes = got.learned.includes("thickness"), pen: string | undefined;
    this.task.doing(null);
    if (got.missing) {
      // Only this one: he shows it, and it goes on.
      const shown = await this.askShown(this.w.mark);
      if (!shown) { const why = fill(this.w.noMark, { app: this.title }); await this.task.end("failed", why, why); return null; }
      const press = (shown.machine as { plan?: Plan } | undefined)?.plan?.steps.find(s => "press" in s) as { press: string } | undefined;
      pen = press && this.stage.things.find(t => t.k === press.press)?.name;
    }
    this.m = this.take(got.manual);
    const ids = trail.plan(all.map(way => ({ words: one ? this.w.drawIt : ways[way], ...how }))), came: string[] = [];
    if (!one) await this.shows(original, "", typeof this.file === "string" ? { path: this.file } : { picture: this.file!.kept });
    for (const [i, way] of all.entries()) {
      trail.begin({ words: one ? this.w.drawIt : ways[way], ...how, run: this.runs = randomUUID() }, ids[i]);
      let r: Drawn = { ok: false, way };
      try {
        this.inTime();
        // What is drawn stays: the next one gets a window of its own, and what only this way needs is learned there.
        if (i) {
          this.task.doing({ kind: "open", what: this.title });
          try { await this.stage.open(this.o.app, AGAIN_MS); } finally { this.task.doing(null); }
          got = await enough.draw(this.m, way, bucket);
          this.task.doing(null);
          this.m = this.take(got.manual);
        }
        const tools = { ...got.tools, ...(pen && !got.tools.pen ? { pen } : {}) }, draws = (seconds: number, goesOn: boolean) => this.task.timed("act", drawPicture(this.task, { picture: this.file!, way, tools, manual: true, seconds, goesOn, ...(i && !goesOn ? { fresh: true } : {}) }, this.m));
        r = await draws(this.task.timing.drawS ?? DRAW_S, false);
        if (r.ok && r.like !== undefined && r.like < (r.most ?? 100) * .8 && !this.task.final) r = await draws(this.task.timing.drawS ?? MORE_S, true);
      } catch (error) { if (this.task.final || error instanceof Limit) throw error; r = { ok: false, way, why: (error as Error).message }; }
      this.note("picture", { ...r });
      if (this.task.final) return null;
      const like = r.like ?? Math.round(((r.bright ?? 0) + (r.lines ?? 0)) / 2), most = r.like === undefined ? 100 : r.most ?? 100, fine = r.ok && (r.like === undefined || like >= most * .8), of = r.ok ? fill(most < 100 ? this.w.likeOf : this.w.like, { like, most }) : clean(r.why, 300);
      if (fine) good++;
      came.push(one ? r.ok ? fill(this.w.drawn, { like, most, app: this.title }) : of : `${ways[way]}: ${of}`);
      trail.end(ids[i], fine ? { state: "done", saw: of } : { state: "failed", why: of });
      if (r.ok && !one) await this.shows(ways[way], of, {});
      if (r.ok && sizes && r.widths?.length) { sizes = false; this.m = this.take(await enough.measured(this.m, got.tools, r.widths)); }
    }
    const says = came.join(" · ");
    await this.task.end(good === all.length ? "done" : "failed", says, says);
    return null;
  }
'''+s[b:]
open(p,"w").write(s)
