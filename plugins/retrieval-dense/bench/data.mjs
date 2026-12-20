/**
 * Synthetic retrieval benchmark data: 40 target documents, each with three queries that should find it —
 * `keyword` (its own words), `paraphrase` (English, few or no shared words) and `zh` (Chinese, cross-lingual) — and
 * an `identifier` query (a ticket code only that document mentions; distractors mention other codes), plus template
 * distractor documents. Hand-written for PKM 5.1 (not a published dataset).
 */
export const TARGETS = [
  ["Tyre rotation", "Rotate the tyres on the automobile every spring so the tread wears evenly.", "rotate tyres automobile", "how often should I swap my car wheels around", "汽车轮胎多久换一次位置"],
  ["Sourdough starter", "Feed the sourdough starter with flour and water twice a day and keep it warm.", "sourdough starter flour", "keeping a natural yeast culture alive for bread", "怎样养面包的天然酵种"],
  ["Python virtual environments", "Create a venv per project and install packages with pip inside it.", "python venv pip", "isolating dependencies for each codebase", "每个项目单独隔离依赖包"],
  ["Password manager", "Store every login in a password manager and enable two-factor authentication.", "password manager two-factor", "keeping my account credentials safe", "如何安全地保存账号密码"],
  ["Houseplant watering", "Water succulents only when the soil is completely dry; overwatering rots the roots.", "water succulents soil", "how much should I irrigate cactus-like plants", "多肉植物应该多久浇一次水"],
  ["Git rebase", "Use interactive rebase to squash commits before opening a pull request.", "interactive rebase squash commits", "combine several changes into one before code review", "提交代码审查前合并多个提交"],
  ["Marathon training", "Increase the weekly long run by ten percent and taper two weeks before the race.", "marathon long run taper", "preparing my body for a 42 kilometre race", "怎么准备跑全程马拉松"],
  ["Coffee extraction", "Grind finer if the espresso tastes sour; coarser if it tastes bitter.", "espresso grind sour bitter", "my morning shot is too acidic", "意式浓缩咖啡太酸怎么办"],
  ["Backup strategy", "Keep three copies of data on two media with one copy offsite.", "backup three copies offsite", "protecting files against a disk failure or fire", "防止硬盘损坏丢失文件"],
  ["Kubernetes rollout", "Roll back a deployment with kubectl rollout undo when the new pods crash.", "kubectl rollout undo deployment", "revert a broken release on the cluster", "集群上的新版本出错如何回退"],
  ["Sleep hygiene", "Keep the bedroom dark and cool and avoid screens an hour before bed.", "bedroom dark screens before bed", "tips to fall asleep faster at night", "晚上怎样更快入睡"],
  ["Budget envelopes", "Split the monthly salary into envelopes for rent, food and savings.", "monthly salary envelopes savings", "allocating my paycheck to spending categories", "如何把工资分配到各项开支"],
  ["SQL index", "Add an index on the column used in the WHERE clause to speed up the query.", "index column where clause query", "my database lookup is slow", "数据库查询太慢怎么优化"],
  ["Bike chain", "Clean and oil the bicycle chain after riding in the rain.", "oil bicycle chain rain", "maintaining the drivetrain of my cycle after wet rides", "雨天骑车后怎么保养链条"],
  ["Tomato seedlings", "Harden off tomato seedlings outdoors for a week before transplanting.", "harden off tomato seedlings transplant", "getting young vegetable plants used to the garden", "番茄幼苗移栽前要做什么"],
  ["Code review etiquette", "Comment on the code, not the author, and suggest concrete alternatives.", "code review comment author alternatives", "giving kind feedback on a colleague's change", "怎样友善地给同事的代码提意见"],
  ["Fire extinguisher", "Pull the pin, aim at the base of the fire, squeeze and sweep.", "pull pin aim base fire", "using the red canister when the kitchen is burning", "厨房着火时怎么用灭火器"],
  ["Jet lag", "Shift your sleep by an hour per day before flying east and seek morning light.", "jet lag sleep flying east light", "adjusting to a new time zone after a long flight", "长途飞行后怎样倒时差"],
  ["Docker image size", "Use a multi-stage build and a slim base image to shrink the container.", "multi-stage build slim base image", "making my container smaller", "怎样减小容器镜像的体积"],
  ["Negotiating salary", "Research the market range and anchor high when the offer arrives.", "salary market range anchor offer", "asking for more pay when I get a job proposal", "拿到录用通知后怎么谈薪水"],
  ["Cast iron pan", "Season the cast iron skillet with a thin layer of oil and bake it.", "season cast iron skillet oil", "caring for a heavy black frying pan", "铸铁锅怎么开锅保养"],
  ["Regex lookahead", "A lookahead asserts that a pattern follows without consuming characters.", "regex lookahead pattern consuming", "match text only if something comes after it", "正则表达式里如何判断后面跟着什么"],
  ["Dog recall", "Reward the puppy with treats every time it comes back when called.", "puppy treats comes back called", "teaching my young hound to return to me", "怎么训练小狗听到叫唤就回来"],
  ["Solar panels", "Point solar panels south at an angle equal to your latitude.", "solar panels south angle latitude", "best orientation for photovoltaic modules on the roof", "屋顶光伏板朝哪个方向最好"],
  ["Meeting notes", "Write decisions and owners at the top of meeting notes, not buried in the text.", "meeting notes decisions owners", "summarising who will do what after a discussion", "会议记录怎么写清楚谁负责什么"],
  ["Unit test mocks", "Mock the network client so unit tests run fast and offline.", "mock network client unit tests", "faking the HTTP layer in automated checks", "测试时如何模拟网络请求"],
  ["Knee pain", "Strengthen the quadriceps and reduce mileage if the knee hurts after running.", "knee hurts running quadriceps", "my joint aches after jogging", "跑步后膝盖疼怎么办"],
  ["Rust ownership", "Each value in Rust has one owner; borrowing lends access without moving it.", "rust owner borrowing moving", "how memory is managed without a garbage collector in this systems language", "Rust 的所有权和借用是什么意思"],
  ["Wine pairing", "Serve red wine with red meat and crisp white wine with fish.", "red wine meat white fish", "which drink goes with steak or salmon", "牛排和三文鱼配什么酒"],
  ["Phishing email", "Check the sender domain and never click links asking for your password.", "phishing sender domain links password", "spotting a fake message trying to steal my login", "怎么识别骗取密码的诈骗邮件"],
  ["Compost heap", "Mix green kitchen scraps with brown leaves and turn the compost weekly.", "compost green scraps brown leaves", "turning food waste into garden soil", "厨余垃圾怎么做成肥料"],
  ["Presentation slides", "Put one idea per slide and use large fonts and few bullet points.", "one idea per slide large fonts", "designing a clear deck for a talk", "演讲幻灯片怎么做得清楚"],
  ["Car battery", "Jump-start a dead car battery by connecting red to positive and black to ground.", "jump-start battery red positive black ground", "my vehicle will not start in the cold", "冬天车打不着火怎么办"],
  ["Learning vocabulary", "Review new words with spaced repetition flashcards every day.", "spaced repetition flashcards words", "memorising foreign terms efficiently", "怎样高效背外语单词"],
  ["TLS certificates", "Renew the TLS certificate before it expires or browsers will show a warning.", "renew tls certificate expires browsers", "the website shows a security error about https", "网站证书过期导致浏览器警告"],
  ["Bread rising", "Let the dough rise in a warm place until it doubles in size.", "dough rise warm doubles", "how long to wait before baking a loaf", "面团要发酵多久才能烤"],
  ["Posture at desk", "Set the monitor at eye level and keep elbows at ninety degrees while typing.", "monitor eye level elbows typing", "avoiding back ache when working at the computer", "长时间用电脑怎么避免腰背痛"],
  ["Caching HTTP", "Send Cache-Control headers so browsers reuse static assets.", "cache-control headers static assets", "making the site load faster on repeat visits", "怎样让网页第二次打开更快"],
  ["Hiking water", "Carry half a litre of water per hour of hiking in hot weather.", "litre water hour hiking hot", "how much to drink on a summer trek", "夏天徒步要带多少水"],
  ["Interview questions", "Prepare stories using situation, task, action and result for behavioural interviews.", "situation task action result interviews", "answering questions about past experiences when applying for a job", "面试时怎么讲述过去的经历"],
];

const TOPICS = ["budget", "roadmap", "hiring", "travel", "garden", "kitchen", "server", "laptop", "music", "reading", "weather", "football", "taxes", "insurance", "furniture"];
const VERBS = ["discussed", "reviewed", "planned", "postponed", "compared", "listed", "updated", "cancelled"];

/** The ticket code of target `i` (distractor `j` gets code(TARGETS.length + j)). */
export const code = i => `OPS-${String(4000 + i * 37).padStart(4, "0")}`;

/** Corpus documents (pkm.knowledge shape): targets first, then distractors. */
export function corpus(distractors = 200) {
  const doc = (i, title, body) => ({ skill_id: `note:bench/${i}`, source_id: `pkm://notes/bench/${i}.md`, source_revision: "1", source_uri: `pkm://notes/bench/${i}.md`,
    content_type: "note", content_hash: `h${i}`, title, description: "", body, metadata: {}, provenance: { provider: "pkm" }, read_only: false });
  const docs = TARGETS.map(([title, body], i) => doc(i, title, `# ${title}\n\n${body}\n\n## Notes\n\nWritten down after trying it myself (ticket ${code(i)}).\n`));
  for (let j = 0; j < distractors; j++) {
    const a = TOPICS[j % TOPICS.length], b = TOPICS[(j * 7 + 3) % TOPICS.length], v = VERBS[j % VERBS.length];
    docs.push(doc(TARGETS.length + j, `Weekly log ${j}`, `# Log ${j}\n\nWe ${v} the ${a} and the ${b}. Nothing else happened this week (ticket ${code(TARGETS.length + j)}).\n`));
  }
  return docs;
}
