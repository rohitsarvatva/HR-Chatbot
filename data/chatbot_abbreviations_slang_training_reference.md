# Chatbot Text Normalization & Abbreviation Dictionary
**Target System:** Rohit AI — Archemist Studio OS v1 Personal Assistant  
**Purpose:** Instant pre-processing dictionary to expand user shortcuts/slang into canonical English *before* Naive Bayes intent classification (`intent-dataset.json`) and RAG retrieval (`rag-engine.js`).

> **Why this speeds up your bot:** When a user types `"how r u ?"` or `"chk my lv bal"`, expanding abbreviations via a zero-latency hash-map lookup (`O(1)`) lets your local Naive Bayes classifier catch `CHITCHAT` or `DB_LOOKUP` immediately in `<1ms` instead of falling back to a slower LLM call.

---

## 1. General Chat & Greetings (`CHITCHAT` Intent)

| Shortform / Slang | Canonical Expansion | Example User Input |
| :--- | :--- | :--- |
| `u` | `you` | `"who r u"` $\rightarrow$ `"who are you"` |
| `r` | `are` | `"how r u"` $\rightarrow$ `"how are you"` |
| `ur` / `urs` | `your` / `yours` | `"whats ur name"` $\rightarrow$ `"what is your name"` |
| `im` / `i'm` | `i am` | `"im good"` $\rightarrow$ `"i am good"` |
| `gm` / `gn` / `ga` / `ge` | `good morning` / `good night` / `good afternoon` / `good evening` | `"gm rohit"` $\rightarrow$ `"good morning rohit"` |
| `hru` / `hr u` | `how are you` | `"hi hru"` $\rightarrow$ `"hi how are you"` |
| `sup` / `wassup` / `wsp` | `what is up` | `"hey sup"` $\rightarrow$ `"hey what is up"` |
| `thx` / `tx` / `ty` / `tq` | `thanks` / `thank you` | `"ty so much"` $\rightarrow$ `"thank you so much"` |
| `tysm` / `tyvm` | `thank you so much` / `thank you very much` | `"tysm"` $\rightarrow$ `"thank you so much"` |
| `np` / `n/p` | `no problem` | `"ok np"` $\rightarrow$ `"okay no problem"` |
| `pls` / `plz` | `please` | `"help me plz"` $\rightarrow$ `"help me please"` |
| `idk` | `i do not know` | `"idk how to do this"` $\rightarrow$ `"i do not know how to do this"` |
| `nvm` | `never mind` | `"ok nvm"` $\rightarrow$ `"okay never mind"` |
| `brb` / `gtg` | `be right back` / `got to go` | `"gtg bye"` $\rightarrow$ `"got to go bye"` |
| `k` / `kk` / `okie` / `oky` | `okay` | `"kk got it"` $\rightarrow$ `"okay got it"` |
| `cya` / `tc` | `see you` / `take care` | `"bye tc"` $\rightarrow$ `"bye take care"` |
| `abt` | `about` | `"tell me abt u"` $\rightarrow$ `"tell me about you"` |
| `bcoz` / `bc` / `cuz` | `because` | `"why bc"` $\rightarrow$ `"why because"` |
| `rn` | `right now` | `"help me rn"` $\rightarrow$ `"help me right now"` |
| `asap` | `as soon as possible` | `"need this asap"` $\rightarrow$ `"need this as soon as possible"` |
| `fyi` | `for your information` | `"fyi"` $\rightarrow$ `"for your information"` |
| `btw` | `by the way` | `"btw thanks"` $\rightarrow$ `"by the way thanks"` |

---

## 2. Question & Action Verbs (Cross-Intent)

| Shortform / Slang | Canonical Expansion | Example User Input |
| :--- | :--- | :--- |
| `wat` / `wht` / `wot` | `what` | `"wht is shift time"` $\rightarrow$ `"what is shift time"` |
| `wen` / `whn` | `when` | `"whn did i login"` $\rightarrow$ `"when did i login"` |
| `whr` / `wer` | `where` | `"whr to upload dsr"` $\rightarrow$ `"where to upload dsr"` |
| `hw` | `how` | `"hw to apply leave"` $\rightarrow$ `"how to apply leave"` |
| `chk` | `check` | `"chk my attendance"` $\rightarrow$ `"check my attendance"` |
| `shw` | `show` | `"shw my leaves"` $\rightarrow$ `"show my leaves"` |
| `upd` | `update` | `"upd vendor rate"` $\rightarrow$ `"update vendor rate"` |
| `del` / `rmv` | `delete` / `remove` | `"del employee"` $\rightarrow$ `"delete employee"` |
| `req` | `request` | `"my leave req"` $\rightarrow$ `"my leave request"` |
| `appr` / `app` | `approved` / `approval` | `"is my leave appr"` $\rightarrow$ `"is my leave approved"` |
| `info` / `dtls` | `information` / `details` | `"session log dtls"` $\rightarrow$ `"session log details"` |
| `msg` | `message` | `"send msg"` $\rightarrow$ `"send message"` |
| `doc` / `docs` | `document` / `documents` | `"upload docs"` $\rightarrow$ `"upload documents"` |
| `admin` | `administration` | `"hr admin"` $\rightarrow$ `"hr administration"` |
| `tmrw` / `2moro` | `tomorrow` | `"leave tmrw"` $\rightarrow$ `"leave tomorrow"` |
| `yst` / `ystd` | `yesterday` | `"attendance yst"` $\rightarrow$ `"attendance yesterday"` |
| `tdy` | `today` | `"login time tdy"` $\rightarrow$ `"login time today"` |
| `mth` / `yr` | `month` / `year` | `"late marks this mth"` $\rightarrow$ `"late marks this month"` |

---

## 3. HR, Attendance & Leave Shortcuts (`DB_LOOKUP` & `POLICY_RAG`)

| Shortform / Slang | Canonical Expansion | Example User Input |
| :--- | :--- | :--- |
| `lv` / `lvs` | `leave` / `leaves` | `"hw many lvs left"` $\rightarrow$ `"how many leaves left"` |
| `cl` | `casual leave` | `"remaining cl"` $\rightarrow$ `"remaining casual leave"` |
| `sl` | `sick leave` | `"sl balance"` $\rightarrow$ `"sick leave balance"` |
| `el` / `pl` | `earned leave` / `paid leave` | `"my pl balance"` $\rightarrow$ `"my paid leave balance"` |
| `pto` | `paid time off` | `"remaining pto"` $\rightarrow$ `"remaining paid time off"` |
| `comp off` / `compoff` / `comp-off` | `compensatory off` | `"comp-off balance"` $\rightarrow$ `"compensatory off balance"` |
| `fnf` / `f&f` | `full and final settlement` | `"fnf payout"` $\rightarrow$ `"full and final settlement payout"` |
| `lop` / `lwp` | `loss of pay` / `leave without pay` | `"any lop this mth"` $\rightarrow$ `"any loss of pay this month"` |
| `shcc` | `sexual harassment complaint committee` | `"shcc members"` $\rightarrow$ `"sexual harassment complaint committee members"` |
| `posh` | `prevention of sexual harassment` | `"posh complaint"` $\rightarrow$ `"prevention of sexual harassment complaint"` |
| `ppe` | `personal protective equipment` | `"site ppe rules"` $\rightarrow$ `"site personal protective equipment rules"` |
| `epc` | `sarvatva epc and turnkey delivery` | `"epc policy"` $\rightarrow$ `"sarvatva epc and turnkey delivery policy"` |
| `md` | `managing director` | `"md approval"` $\rightarrow$ `"managing director approval"` |
| `hrd` | `human resources department` | `"manager hrd"` $\rightarrow$ `"manager human resources department"` |
| `att` / `attn` | `attendance` | `"my attn summary"` $\rightarrow$ `"my attendance summary"` |
| `cal` | `calendar` | `"duty cal"` $\rightarrow$ `"duty calendar"` |
| `bal` | `balance` | `"chk lv bal"` $\rightarrow$ `"check leave balance"` |
| `emp` | `employee` | `"add new emp"` $\rightarrow$ `"add new employee"` |
| `mgr` | `manager` | `"mgr approval"` $\rightarrow$ `"manager approval"` |
| `wfh` | `work from home` | `"wfh policy"` $\rightarrow$ `"work from home policy"` |
| `ot` | `overtime` | `"hourly ot rate"` $\rightarrow$ `"hourly overtime rate"` |
| `sal` | `salary` | `"base sal"` $\rightarrow$ `"base salary"` |
| `hr` | `human resources` | `"pending hr"` $\rightarrow$ `"pending human resources"` |

---

## 4. Archemist Studio OS Domain Shortcuts (`POLICY_RAG`)

| Shortform / Slang | Canonical Expansion | System Section |
| :--- | :--- | :--- |
| `dsr` | `daily site report` | Section 3: Site Engineering |
| `gfc` | `good for construction` | Section 4: Architecture & Design |
| `po` | `purchase order` | Section 5: Procurement & Vendor |
| `boq` | `bill of quantities` | Procurement / Project Estimation |
| `cad` | `computer aided design` | Section 4: Architecture & Design |
| `rev` | `revision` | Section 4: Drawing Revisions (`Rev_2.1`) |
| `rbac` | `role based access control` | Section 2: HR & Admin |
| `ist` | `indian standard time` | Section 1: Shift Window (`09:30 AM IST`) |
| `faq` | `frequently asked questions` | Section 6: Quick Troubleshooting |
| `csv` | `comma separated values` | Section 2: Bulk Data Import |
| `dept` | `department` | Cross-Department Handover |
| `proj` | `project` | Global Project Switcher |
| `eng` / `site eng` | `engineer` / `site engineer` | Section 3: Site Engineering |
| `arch` | `architect` | Section 4: Architecture & Design |

---

## 5. Ready-to-Use Code Implementation (`normalizeQuery.js`)

Drop this lightweight normalizer right before your Naive Bayes intent classifier and `detectQueryCategory()` in `rag-engine.js`:

```javascript
const ABBREVIATION_MAP = {
  // General & Greetings
  u: "you",
  r: "are",
  ur: "your",
  urs: "yours",
  im: "i am",
  gm: "good morning",
  gn: "good night",
  ga: "good afternoon",
  ge: "good evening",
  hru: "how are you",
  sup: "what is up",
  wassup: "what is up",
  thx: "thanks",
  tx: "thanks",
  ty: "thank you",
  tq: "thank you",
  tysm: "thank you so much",
  np: "no problem",
  pls: "please",
  plz: "please",
  idk: "i do not know",
  nvm: "never mind",
  brb: "be right back",
  gtg: "got to go",
  k: "okay",
  kk: "okay",
  okie: "okay",
  oky: "okay",
  cya: "see you",
  tc: "take care",
  abt: "about",
  bcoz: "because",
  bc: "because",
  cuz: "because",
  rn: "right now",
  asap: "as soon as possible",
  btw: "by the way",

  // Questions & Actions
  wat: "what",
  wht: "what",
  wot: "what",
  wen: "when",
  whn: "when",
  whr: "where",
  wer: "where",
  hw: "how",
  chk: "check",
  shw: "show",
  upd: "update",
  del: "delete",
  rmv: "remove",
  req: "request",
  appr: "approved",
  dtls: "details",
  msg: "message",
  doc: "document",
  docs: "documents",
  tmrw: "tomorrow",
  "2moro": "tomorrow",
  yst: "yesterday",
  ystd: "yesterday",
  tdy: "today",
  mth: "month",
  yr: "year",

  // HR, Attendance & Leave
  lv: "leave",
  lvs: "leaves",
  cl: "casual leave",
  sl: "sick leave",
  el: "earned leave",
  pl: "paid leave",
  pto: "paid time off",
  compoff: "compensatory off",
  "comp-off": "compensatory off",
  fnf: "full and final settlement",
  "f&f": "full and final settlement",
  lop: "loss of pay",
  lwp: "leave without pay",
  shcc: "sexual harassment complaint committee",
  posh: "prevention of sexual harassment",
  ppe: "personal protective equipment",
  epc: "sarvatva epc and turnkey delivery",
  md: "managing director",
  hrd: "human resources department",
  att: "attendance",
  attn: "attendance",
  cal: "calendar",
  bal: "balance",
  emp: "employee",
  mgr: "manager",
  wfh: "work from home",
  ot: "overtime",
  sal: "salary",

  // Studio OS Domain
  dsr: "daily site report",
  gfc: "good for construction",
  po: "purchase order",
  boq: "bill of quantities",
  rev: "revision",
  dept: "department",
  proj: "project",
  eng: "engineer",
  arch: "architect"
};

export function normalizeUserQuery(rawQuery) {
  if (!rawQuery || typeof rawQuery !== "string") return "";

  return rawQuery
    .toLowerCase()
    .replace(/[^\w\s@/-]/g, " ") // strip punctuation except @, /, -
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => ABBREVIATION_MAP[token] || token)
    .join(" ");
}
```