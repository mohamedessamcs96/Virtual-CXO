/**
 * Content for /flow/concepts: the business ideas behind the numbers (revenue, cash flow, margin…), for an owner
 * who is not a finance person. Every text is written in English and Arabic; the page picks one by the language switch.
 * Examples use small round numbers (thousands of EGP) and were checked by hand: each line can be redone with a calculator.
 * Definitions match the dashboard (src/app/app/page.tsx KPI_INFO) and the board's tiers (backend/core/board/orchestrator.py).
 */
import type { L } from "./models-guide";

export type ConceptPart = { n: number; title: L; intro: L };

export type Concept = {
  id: string;
  part: number;
  name: L;
  /** One sentence: what it means. */
  plain: L;
  analogy: L;
  formula?: L;
  example: { setup: L; lines: L[]; result: L };
  where: L;
  watch: L;
  /** Optional link to the model that computes it, on /flow/models. */
  model?: { id: string; label: L };
};

export const CONCEPT_PARTS: ConceptPart[] = [
  { n: 1, title: { en: "Where the money comes from and goes", ar: "من أين تأتي الأموال وأين تذهب" }, intro: { en: "The five numbers on every income statement, from what you sell to what you keep.", ar: "الأرقام الخمسة في كل قائمة دخل، من ما تبيعه إلى ما يبقى لك." } },
  { n: 2, title: { en: "Cash: what is really in the till", ar: "النقد: ما في الخزنة فعلًا" }, intro: { en: "A company can be profitable and still run out of money. These are the words for that.", ar: "قد تكون الشركة رابحة ومع ذلك تنفد منها الأموال. هذه هي الكلمات التي تصف ذلك." } },
  { n: 3, title: { en: "Growth and marketing", ar: "النمو والتسويق" }, intro: { en: "What a customer costs, what an ad really returns, and how a price change plays out.", ar: "كم يكلّفك العميل، وماذا يعيد الإعلان فعلًا، وكيف يؤثر تغيير السعر." } },
  { n: 4, title: { en: "Reading what the board tells you", ar: "قراءة ما يقوله المجلس" }, intro: { en: "Forecasts, ranges, scenarios and why an answer says \"Recommended\" or \"Best estimate\".", ar: "التوقعات والنطاقات والسيناريوهات، ولماذا تقول الإجابة «موصى به» أو «أفضل تقدير»." } },
];

export const CONCEPTS: Concept[] = [
  /* ---------------------------------------------------------------- part 1 */
  {
    id: "revenue",
    part: 1,
    name: { en: "Revenue", ar: "الإيرادات" },
    plain: { en: "The total value of what you sold in a period, before taking out any cost.", ar: "إجمالي قيمة ما بعته خلال فترة، قبل خصم أي تكلفة." },
    analogy: { en: "The number on the cash register tape at the end of the day. It says how much came in, not how much you keep.", ar: "الرقم المطبوع في شريط الكاشير آخر اليوم. يخبرك كم دخل، لا كم يبقى لك." },
    formula: { en: "revenue = units sold × price", ar: "الإيرادات = عدد الوحدات المباعة × السعر" },
    example: {
      setup: { en: "A clothing shop sells 400 shirts in a month at EGP 500 each.", ar: "محل ملابس يبيع 400 قميص في الشهر بسعر 500 جنيه للقميص." },
      lines: [
        { en: "400 × 500 = EGP 200,000.", ar: "400 × 500 = 200,000 جنيه." },
        { en: "If 100 of those shirts were sold on credit and not yet paid, the revenue is still 200,000, but the cash that arrived is lower. See Cash flow below.", ar: "إذا بيع 100 قميص منها بالأجل ولم يُدفع ثمنها بعد، تبقى الإيرادات 200,000، لكن النقد الذي وصل أقل. انظر التدفق النقدي أدناه." },
      ],
      result: { en: "Revenue this month: EGP 200,000.", ar: "إيرادات هذا الشهر: 200,000 جنيه." },
    },
    where: { en: "Dashboard: \"Revenue vs plan\", with a forecast for the next 3 months.", ar: "لوحة التحكم: «الإيرادات مقابل الخطة»، مع توقع للأشهر الثلاثة القادمة." },
    watch: { en: "Growing revenue is not the same as growing profit. A company can sell more and earn less if each sale costs more than it brings.", ar: "نمو الإيرادات لا يعني نمو الربح. قد تبيع الشركة أكثر وتربح أقل إذا كلّفتها كل عملية بيع أكثر مما تجلبه." },
    model: { id: "forecast", label: { en: "How the forecast is made", ar: "كيف يُحسب التوقع" } },
  },
  {
    id: "direct-cost",
    part: 1,
    name: { en: "Direct cost", ar: "التكلفة المباشرة" },
    plain: { en: "What it costs to deliver exactly what you sold: goods, materials, payment fees, delivery. It rises and falls with sales.", ar: "ما يكلّفك لتسليم ما بعته تحديدًا: البضاعة والخامات ورسوم الدفع والتوصيل. ترتفع وتنخفض مع المبيعات." },
    analogy: { en: "The price you paid the baker for each loaf you resell. Sell no loaves, pay nothing.", ar: "ما دفعته للمخبز مقابل كل رغيف تعيد بيعه. لا تبيع أرغفة، لا تدفع شيئًا." },
    formula: { en: "direct cost = units sold × cost per unit", ar: "التكلفة المباشرة = عدد الوحدات المباعة × تكلفة الوحدة" },
    example: {
      setup: { en: "The same shop pays EGP 300 per shirt, delivery and card fees included.", ar: "المحل نفسه يدفع 300 جنيه ثمن القميص شاملة التوصيل ورسوم البطاقة." },
      lines: [{ en: "400 × 300 = EGP 120,000.", ar: "400 × 300 = 120,000 جنيه." }, { en: "If it sells 500 shirts next month, direct cost becomes 150,000 on its own.", ar: "إذا باع 500 قميص الشهر القادم، تصبح التكلفة المباشرة 150,000 تلقائيًا." }],
      result: { en: "Direct cost this month: EGP 120,000.", ar: "التكلفة المباشرة هذا الشهر: 120,000 جنيه." },
    },
    where: { en: "Monthly close (\"Direct cost\") and the dashboard's driver tree under Gross profit.", ar: "الإغلاق الشهري («التكلفة المباشرة») وشجرة المؤثرات في لوحة التحكم تحت إجمالي الربح." },
    watch: { en: "Rent and salaries are usually not direct costs. If you put them here, your margin looks worse than it is and the board's advice will be off.", ar: "الإيجار والرواتب ليست عادةً تكلفة مباشرة. إذا وضعتها هنا يبدو هامشك أسوأ مما هو، وتنحرف نصائح المجلس." },
  },
  {
    id: "gross-margin",
    part: 1,
    name: { en: "Gross profit and gross margin", ar: "إجمالي الربح وهامش الربح" },
    plain: { en: "Gross profit is what is left of each sale after its direct cost. Gross margin is that, as a share of revenue.", ar: "إجمالي الربح هو ما يتبقى من البيع بعد خصم تكلفته المباشرة. وهامش الربح هو ذلك كنسبة من الإيرادات." },
    analogy: { en: "Of every EGP 100 a customer hands you, how many pounds are left after paying for what they took home.", ar: "من كل 100 جنيه يدفعها العميل، كم جنيهًا يبقى بعد أن تدفع ثمن ما أخذه معه." },
    formula: { en: "gross profit = revenue − direct cost\ngross margin = gross profit ÷ revenue", ar: "إجمالي الربح = الإيرادات − التكلفة المباشرة\nهامش الربح = إجمالي الربح ÷ الإيرادات" },
    example: {
      setup: { en: "Revenue 200,000 and direct cost 120,000.", ar: "الإيرادات 200,000 والتكلفة المباشرة 120,000." },
      lines: [
        { en: "Gross profit = 200,000 − 120,000 = EGP 80,000.", ar: "إجمالي الربح = 200,000 − 120,000 = 80,000 جنيه." },
        { en: "Gross margin = 80,000 ÷ 200,000 = 40%.", ar: "هامش الربح = 80,000 ÷ 200,000 = 40%." },
        { en: "If the shop raises the price to 550 and the cost stays 300: revenue 220,000, gross profit 100,000, margin about 45%.", ar: "إذا رفع المحل السعر إلى 550 وبقيت التكلفة 300: الإيرادات 220,000 وإجمالي الربح 100,000 والهامش حوالي 45%." },
      ],
      result: { en: "40% of each sale is available to pay for everything else: rent, salaries, ads and profit.", ar: "40% من كل عملية بيع متاحة لدفع كل شيء آخر: الإيجار والرواتب والإعلانات والربح." },
    },
    where: { en: "Dashboard: \"Gross margin\" card. The board uses it to turn extra sales into extra profit.", ar: "لوحة التحكم: بطاقة «هامش الربح الإجمالي». ويستخدمه المجلس لتحويل المبيعات الإضافية إلى ربح إضافي." },
    watch: { en: "Margin is a percentage; gross profit is money. A low margin with huge volume can still beat a high margin with little volume.", ar: "الهامش نسبة، وإجمالي الربح مبلغ. قد يتفوق هامش منخفض مع حجم ضخم على هامش مرتفع مع حجم صغير." },
  },
  {
    id: "opex",
    part: 1,
    name: { en: "Operating expenses", ar: "المصاريف التشغيلية" },
    plain: { en: "The cost of keeping the business open, whether you sell a lot or a little: rent, salaries, ads, software.", ar: "تكلفة إبقاء النشاط مفتوحًا، سواء بعت كثيرًا أم قليلًا: الإيجار والرواتب والإعلانات والبرامج." },
    analogy: { en: "The electricity bill of the shop: it arrives even on a day with no customers.", ar: "فاتورة كهرباء المحل: تصلك حتى في يوم بلا زبائن." },
    example: {
      setup: { en: "Rent 20,000, salaries 25,000, Meta ads 5,000 (EGP a month).", ar: "الإيجار 20,000 والرواتب 25,000 وإعلانات ميتا 5,000 (جنيه شهريًا)." },
      lines: [{ en: "Total: 20,000 + 25,000 + 5,000 = EGP 50,000.", ar: "المجموع: 20,000 + 25,000 + 5,000 = 50,000 جنيه." }, { en: "Selling 100 fewer shirts doesn't change it.", ar: "بيع 100 قميص أقل لا يغيّرها." }],
      result: { en: "Operating expenses: EGP 50,000 a month. Ads are counted here, not in direct cost.", ar: "المصاريف التشغيلية: 50,000 جنيه شهريًا. الإعلانات تُحسب هنا لا في التكلفة المباشرة." },
    },
    where: { en: "Monthly close (\"Operating expense\") and Settings. The ad spend the board optimises is part of it.", ar: "الإغلاق الشهري («المصاريف التشغيلية») والإعدادات. وإنفاق الإعلانات الذي يحسّنه المجلس جزء منها." },
    watch: { en: "Because these costs stay when sales fall, they are what turns a slow month into a loss.", ar: "لأن هذه التكاليف تبقى عند انخفاض المبيعات، فهي ما يحوّل الشهر الضعيف إلى خسارة." },
  },
  {
    id: "operating-profit",
    part: 1,
    name: { en: "Operating profit", ar: "الربح التشغيلي" },
    plain: { en: "What the month earned after every cost of running the business.", ar: "ما كسبه الشهر بعد كل تكاليف تشغيل النشاط." },
    analogy: { en: "The bottom line of the month: all the money in, minus all the money the business had to spend to earn it.", ar: "الخلاصة النهائية للشهر: كل الأموال الداخلة ناقص كل ما اضطر النشاط إلى إنفاقه ليكسبها." },
    formula: { en: "operating profit = revenue − direct cost − operating expenses", ar: "الربح التشغيلي = الإيرادات − التكلفة المباشرة − المصاريف التشغيلية" },
    example: {
      setup: { en: "Revenue 200,000, direct cost 120,000, operating expenses 50,000.", ar: "الإيرادات 200,000 والتكلفة المباشرة 120,000 والمصاريف التشغيلية 50,000." },
      lines: [{ en: "200,000 − 120,000 − 50,000 = EGP 30,000.", ar: "200,000 − 120,000 − 50,000 = 30,000 جنيه." }, { en: "As a share of revenue: 30,000 ÷ 200,000 = 15%.", ar: "كنسبة من الإيرادات: 30,000 ÷ 200,000 = 15%." }],
      result: { en: "Operating profit: EGP 30,000 (15%).", ar: "الربح التشغيلي: 30,000 جنيه (15%)." },
    },
    where: { en: "Dashboard: \"Operating profit\" card. It is what the board tries to raise, and every recommendation shows its effect on it.", ar: "لوحة التحكم: بطاقة «الربح التشغيلي». وهو ما يحاول المجلس رفعه، وتعرض كل توصية أثرها عليه." },
    watch: { en: "This is before tax and loan interest, and it is not cash. Next section.", ar: "هذا قبل الضريبة وفوائد القروض، وهو ليس نقدًا. وهذا موضوع القسم التالي." },
  },

  /* ---------------------------------------------------------------- part 2 */
  {
    id: "cash-flow",
    part: 2,
    name: { en: "Cash flow", ar: "التدفق النقدي" },
    plain: { en: "The money that actually entered and left your bank in a period. It can differ a lot from profit.", ar: "الأموال التي دخلت بنكك وخرجت منه فعلًا خلال فترة. وقد يختلف كثيرًا عن الربح." },
    analogy: { en: "Profit is the score on the scoreboard; cash is the fuel in the tank. You can be ahead on points and still stop on the road.", ar: "الربح هو النتيجة على لوحة المباراة، والنقد هو الوقود في الخزان. قد تتقدم بالنقاط وتتوقف مع ذلك في منتصف الطريق." },
    formula: { en: "cash flow = cash that came in − cash that went out", ar: "التدفق النقدي = النقد الداخل − النقد الخارج" },
    example: {
      setup: { en: "The shop earned an operating profit of 30,000. But wholesale customers paid only 150,000 of the 200,000 they owe, and it paid 120,000 to suppliers and 50,000 in expenses.", ar: "حقق المحل ربحًا تشغيليًا 30,000. لكن عملاء الجملة دفعوا 150,000 فقط من 200,000 المستحقة عليهم، ودفع المحل 120,000 للموردين و50,000 مصاريف." },
      lines: [
        { en: "Cash in: 150,000. Cash out: 120,000 + 50,000 = 170,000.", ar: "النقد الداخل: 150,000. النقد الخارج: 120,000 + 50,000 = 170,000." },
        { en: "Cash flow = 150,000 − 170,000 = −20,000.", ar: "التدفق النقدي = 150,000 − 170,000 = −20,000." },
      ],
      result: { en: "Profit +30,000 but cash fell by 20,000. The 50,000 difference is money customers still owe.", ar: "الربح +30,000 لكن النقد انخفض 20,000. والفرق 50,000 هو أموال لا يزال العملاء مدينين بها." },
    },
    where: { en: "Dashboard: \"Cash at month end\", and the cash path in the Scenario Lab. The board checks the cash path of every plan month by month.", ar: "لوحة التحكم: «النقد في نهاية الشهر»، ومسار النقد في مختبر السيناريوهات. ويفحص المجلس مسار النقد لكل خطة شهرًا بشهر." },
    watch: { en: "Many profitable companies close because of cash, not profit: they grow faster than their customers pay.", ar: "كثير من الشركات الرابحة تُغلق بسبب النقد لا الربح: تنمو أسرع مما يدفع عملاؤها." },
    model: { id: "montecarlo", label: { en: "How the cash path is simulated", ar: "كيف يُحاكى مسار النقد" } },
  },
  {
    id: "cash-floor",
    part: 2,
    name: { en: "Cash floor", ar: "الحد الأدنى للنقد" },
    plain: { en: "The smallest amount of cash you refuse to go below, set by you. The board treats it as a hard rule.", ar: "أقل مبلغ نقدي ترفض النزول تحته، تحدده أنت. ويعامله المجلس كقاعدة صارمة." },
    analogy: { en: "The fuel warning light. You decide at what level it comes on, and you plan the trip so it never does.", ar: "ضوء تحذير الوقود. أنت تحدد عند أي مستوى يضيء، وتخطط الرحلة بحيث لا يضيء أبدًا." },
    example: {
      setup: { en: "You set the cash floor at 100,000. Cash today is 340,000. A new branch needs 260,000 up front.", ar: "حددت الحد الأدنى للنقد عند 100,000. والنقد اليوم 340,000. وفرع جديد يحتاج 260,000 مقدمًا." },
      lines: [
        { en: "340,000 − 260,000 = 80,000, which is under the floor of 100,000.", ar: "340,000 − 260,000 = 80,000، وهو أقل من الحد 100,000." },
        { en: "Mashura tests the plan in thousands of possible futures. A plan that drops under the floor in more than 1 future in 10 is ruled out, however good its profit looks.", ar: "يختبر مشورة الخطة في آلاف المستقبلات المحتملة. والخطة التي تنزل تحت الحد في أكثر من مستقبل من كل 10 تُستبعد، مهما بدا ربحها جيدًا." },
      ],
      result: { en: "The branch as planned is ruled out; a smaller or staged version that keeps cash above 100,000 can still be recommended.", ar: "الفرع كما هو مخطط يُستبعد؛ أما نسخة أصغر أو على مراحل تُبقي النقد فوق 100,000 فيمكن أن تُوصى بها." },
    },
    where: { en: "Settings (\"Cash floor\"), the dashboard's cash chart and every decision's \"cash floor at risk\".", ar: "الإعدادات («الحد الأدنى للنقد»)، ورسم النقد في لوحة التحكم، وعبارة «الحد الأدنى للنقد معرّض للخطر» في كل قرار." },
    watch: { en: "Set it to a real number: what you need to pay salaries and suppliers for a few weeks, not zero.", ar: "اجعله رقمًا حقيقيًا: ما تحتاجه لدفع الرواتب والموردين لعدة أسابيع، لا صفرًا." },
    model: { id: "chance", label: { en: "The chance rule behind it", ar: "قاعدة الاحتمال خلفه" } },
  },
  {
    id: "cash-cover",
    part: 2,
    name: { en: "Cash cover", ar: "تغطية النقد بالأشهر" },
    plain: { en: "How many months of all your costs your cash could pay for, even if no money came in.", ar: "كم شهرًا من كل تكاليفك يستطيع نقدك دفعه، حتى لو لم يدخل أي مال." },
    analogy: { en: "How many days your family could live on the savings if the salary stopped tomorrow.", ar: "كم يومًا تستطيع أسرتك العيش من المدخرات لو توقف الراتب غدًا." },
    formula: { en: "cash cover = cash ÷ average monthly (direct cost + operating expenses)", ar: "تغطية النقد = النقد ÷ متوسط التكاليف الشهرية (التكلفة المباشرة + المصاريف التشغيلية)" },
    example: {
      setup: { en: "Cash 340,000. Monthly direct cost 120,000 and operating expenses 50,000.", ar: "النقد 340,000. التكلفة المباشرة الشهرية 120,000 والمصاريف التشغيلية 50,000." },
      lines: [{ en: "Monthly costs: 120,000 + 50,000 = 170,000.", ar: "التكاليف الشهرية: 120,000 + 50,000 = 170,000." }, { en: "340,000 ÷ 170,000 = 2.0 months.", ar: "340,000 ÷ 170,000 = 2.0 شهر." }],
      result: { en: "Cash covers 2 months of costs.", ar: "النقد يغطي شهرين من التكاليف." },
    },
    where: { en: "Dashboard: \"Cash cover\" card, with a safety target. Every decision shows how it changes cash cover.", ar: "لوحة التحكم: بطاقة «تغطية النقد»، مع هدف أمان. وكل قرار يعرض كيف يغيّر تغطية النقد." },
    watch: { en: "It is a liquidity check, not the same as runway (next). A company with 2 months of cover can still be profitable.", ar: "هو فحص للسيولة، وليس هو نفسه المدة المتاحة (التالي). قد تكون شركة تغطيتها شهران رابحة." },
  },
  {
    id: "runway",
    part: 2,
    name: { en: "Runway", ar: "المدة المتاحة (Runway)" },
    plain: { en: "How long your cash lasts if the business keeps losing money at today's rate. It only exists when the company is losing money.", ar: "كم يدوم نقدك إذا استمر النشاط في الخسارة بالمعدل الحالي. ولا وجود له إلا عندما تخسر الشركة." },
    analogy: { en: "A leaking tank: how many hours until empty at the current leak, not how big the tank is.", ar: "خزان يتسرب: كم ساعة حتى يفرغ بمعدل التسرب الحالي، لا حجم الخزان." },
    formula: { en: "runway = cash ÷ average monthly operating loss", ar: "المدة المتاحة = النقد ÷ متوسط الخسارة التشغيلية الشهرية" },
    example: {
      setup: { en: "Cash 340,000. The company loses 40,000 a month on average over the last 3 months.", ar: "النقد 340,000. وتخسر الشركة 40,000 شهريًا في المتوسط خلال آخر 3 أشهر." },
      lines: [{ en: "340,000 ÷ 40,000 = 8.5 months.", ar: "340,000 ÷ 40,000 = 8.5 شهر." }, { en: "If it loses 80,000 a month instead, runway halves to 4.25 months.", ar: "وإذا خسرت 80,000 شهريًا بدلًا من ذلك، تنخفض المدة إلى النصف: 4.25 شهر." }],
      result: { en: "Runway: 8.5 months to fix the losses or raise money.", ar: "المدة المتاحة: 8.5 شهر لإصلاح الخسائر أو جمع تمويل." },
    },
    where: { en: "Dashboard: \"Cash runway at current burn\" card (shown when the company is losing money; otherwise that tile shows operating profit) and the Scenario Lab.", ar: "لوحة التحكم: بطاقة «مدة النقد بمعدل الحرق الحالي» (تظهر عندما تخسر الشركة؛ وإلا تعرض البطاقة الربح التشغيلي) ومختبر السيناريوهات." },
    watch: { en: "If the company is profitable there is nothing to count down, so the card shows operating profit instead.", ar: "إذا كانت الشركة رابحة فلا شيء لنعدّه تنازليًا، لذلك تعرض البطاقة الربح التشغيلي بدلًا منه." },
  },

  /* ---------------------------------------------------------------- part 3 */
  {
    id: "cac",
    part: 3,
    name: { en: "Customer acquisition cost (CAC)", ar: "تكلفة اكتساب العميل (CAC)" },
    plain: { en: "How much you spend, on average, to win one new customer.", ar: "كم تنفق في المتوسط لتكسب عميلًا جديدًا واحدًا." },
    analogy: { en: "The price of the bait and the boat, divided by the fish you actually caught.", ar: "ثمن الطُّعم والقارب، مقسومًا على الأسماك التي صدتها فعلًا." },
    formula: { en: "CAC = marketing and sales cost ÷ new customers", ar: "تكلفة اكتساب العميل = تكلفة التسويق والمبيعات ÷ عدد العملاء الجدد" },
    example: {
      setup: { en: "In a month: ads 30,000 and the salaries of two salespeople 30,000. It wins 30 new customers.", ar: "في شهر: إعلانات 30,000 ورواتب مندوبين اثنين 30,000. ويكسب 30 عميلًا جديدًا." },
      lines: [{ en: "Cost: 30,000 + 30,000 = 60,000.", ar: "التكلفة: 30,000 + 30,000 = 60,000." }, { en: "60,000 ÷ 30 = EGP 2,000 per customer.", ar: "60,000 ÷ 30 = 2,000 جنيه للعميل." }],
      result: { en: "CAC: EGP 2,000. Counting only the ads (30,000 ÷ 30 = 1,000) would have made it look half as expensive.", ar: "CAC: 2,000 جنيه. ولو حسبنا الإعلانات فقط (30,000 ÷ 30 = 1,000) لبدت التكلفة نصف ذلك." },
    },
    where: { en: "Inside the board's channel models: Meta, Google and outbound each have their own cost per customer.", ar: "داخل نماذج القنوات لدى المجلس: لكل من ميتا وجوجل والبيع المباشر تكلفته الخاصة لكل عميل." },
    watch: { en: "Count every cost of winning the customer, not just ads. And compare it with what a customer brings back (see Payback).", ar: "احسب كل تكلفة كسب العميل لا الإعلانات فقط. وقارنها بما يعيده العميل (انظر فترة الاسترداد)." },
    model: { id: "hill", label: { en: "How a channel's response is modelled", ar: "كيف تُنمذج استجابة القناة" } },
  },
  {
    id: "win-rate",
    part: 3,
    name: { en: "Win rate (conversion)", ar: "معدل الإغلاق (التحويل)" },
    plain: { en: "Out of everyone who showed interest, the share who actually bought.", ar: "من بين كل من أبدى اهتمامًا، نسبة من اشترى فعلًا." },
    analogy: { en: "Of the people who walk into the shop, how many leave with a bag.", ar: "من بين من يدخلون المحل، كم يخرج منهم ومعه كيس." },
    formula: { en: "win rate = customers won ÷ enquiries (or proposals)", ar: "معدل الإغلاق = العملاء الذين اشتروا ÷ الاستفسارات (أو العروض)" },
    example: {
      setup: { en: "40 enquiries in a month, 10 became customers.", ar: "40 استفسارًا في الشهر، 10 منها تحولوا إلى عملاء." },
      lines: [
        { en: "10 ÷ 40 = 25%.", ar: "10 ÷ 40 = 25%." },
        { en: "Ads bring 20 more enquiries at the same rate: 60 × 25% = 15 customers, 5 more than before.", ar: "تجلب الإعلانات 20 استفسارًا إضافيًا بنفس المعدل: 60 × 25% = 15 عميلًا، أي 5 أكثر من قبل." },
      ],
      result: { en: "At 25%, each extra enquiry is worth a quarter of a customer.", ar: "عند 25%، كل استفسار إضافي يساوي ربع عميل." },
    },
    where: { en: "The \"Update numbers\" panel (\"Win rate on new deals\" or \"Share of enquiries that buy\"). Sales hires and outbound spend are valued with it.", ar: "لوحة «تحديث الأرقام» («معدل الفوز بالصفقات الجديدة» أو «نسبة الاستفسارات التي تشتري»). وتُقدَّر به قيمة تعيين المندوبين وإنفاق البيع المباشر." },
    watch: { en: "A low win rate may mean poor leads, a weak offer or a slow reply, not just \"bad salespeople\".", ar: "معدل الإغلاق المنخفض قد يعني عملاء محتملين غير مناسبين أو عرضًا ضعيفًا أو ردًا بطيئًا، لا «مندوبين سيئين» فقط." },
  },
  {
    id: "roas",
    part: 3,
    name: { en: "Return on ad spend (ROAS) vs real profit", ar: "العائد على الإعلان (ROAS) مقابل الربح الفعلي" },
    plain: { en: "ROAS is the sales an ad brings per pound spent. It ignores what the sold goods cost, so it overstates how good an ad is.", ar: "ROAS هو المبيعات التي يجلبها الإعلان لكل جنيه منفق. وهو يتجاهل تكلفة ما بيع، لذلك يبالغ في جودة الإعلان." },
    analogy: { en: "Counting a taxi's takings without subtracting petrol: the number is big, the profit is not.", ar: "حساب إيراد سيارة الأجرة دون خصم البنزين: الرقم كبير والربح ليس كذلك." },
    formula: { en: "ROAS = sales from the ad ÷ ad spend\nbreak-even ROAS = 1 ÷ gross margin", ar: "عائد الإعلان = المبيعات من الإعلان ÷ إنفاق الإعلان\nعائد الإعلان عند التعادل = 1 ÷ هامش الربح الإجمالي" },
    example: {
      setup: { en: "Meta ads cost 10,000 and brought sales of 40,000. Gross margin is 40%.", ar: "كلّفت إعلانات ميتا 10,000 وجلبت مبيعات 40,000. وهامش الربح الإجمالي 40%." },
      lines: [
        { en: "ROAS = 40,000 ÷ 10,000 = 4×. Sounds great.", ar: "عائد الإعلان = 40,000 ÷ 10,000 = 4×. يبدو ممتازًا." },
        { en: "Gross profit on those sales: 40,000 × 40% = 16,000. Minus the ads: 16,000 − 10,000 = +6,000.", ar: "إجمالي الربح من تلك المبيعات: 40,000 × 40% = 16,000. بعد خصم الإعلانات: 16,000 − 10,000 = +6,000." },
        { en: "Break-even ROAS = 1 ÷ 0.40 = 2.5×. At 2.5×: 25,000 × 40% = 10,000, so profit is zero.", ar: "عائد الإعلان عند التعادل = 1 ÷ 0.40 = 2.5×. عند 2.5×: 25,000 × 40% = 10,000، فالربح صفر." },
      ],
      result: { en: "A 4× ROAS left only EGP 6,000 of profit, and below 2.5× the ads lose money.", ar: "ROAS بقيمة 4× لم يترك سوى 6,000 جنيه ربحًا، وتحت 2.5× تخسر الإعلانات." },
    },
    where: { en: "Mashura does not rank ads by ROAS: every option is shown as profit after the ad cost, over 12 months.", ar: "لا يرتّب مشورة الإعلانات بحسب ROAS: كل خيار يُعرض كربح بعد تكلفة الإعلان، على مدى 12 شهرًا." },
    watch: { en: "Ad platforms report ROAS because it looks good. The question to ask is how much is left after the cost.", ar: "منصات الإعلان تعرض ROAS لأنه يبدو جيدًا. والسؤال الصحيح: كم يتبقى بعد التكلفة." },
  },
  {
    id: "diminishing",
    part: 3,
    name: { en: "Diminishing returns", ar: "تناقص العائد" },
    plain: { en: "The more you spend on one channel, the less each extra pound brings.", ar: "كلما زاد إنفاقك على قناة واحدة، قلّ ما يجلبه كل جنيه إضافي." },
    analogy: { en: "Watering a plant: the first cup helps a lot, the tenth cup drowns it.", ar: "سقي نبتة: الكوب الأول يفيد كثيرًا، والكوب العاشر يغرقها." },
    example: {
      setup: { en: "A Meta budget of 10,000 brings 40 customers. 20,000 brings 60, and 30,000 brings 70 (illustrative numbers).", ar: "ميزانية ميتا 10,000 تجلب 40 عميلًا. و20,000 تجلب 60، و30,000 تجلب 70 (أرقام توضيحية)." },
      lines: [
        { en: "First 10,000: 40 customers, EGP 250 each.", ar: "أول 10,000: 40 عميلًا، بتكلفة 250 جنيهًا للعميل." },
        { en: "Second 10,000: only 20 more, EGP 500 each.", ar: "الـ10,000 الثانية: 20 عميلًا إضافيًا فقط، بتكلفة 500 جنيه للعميل." },
        { en: "Third 10,000: only 10 more, EGP 1,000 each.", ar: "الـ10,000 الثالثة: 10 عملاء إضافيين فقط، بتكلفة 1,000 جنيه للعميل." },
      ],
      result: { en: "Doubling the budget did not double the customers. The best money is often the next pound on a second channel, not on the first.", ar: "مضاعفة الميزانية لم تضاعف العملاء. وأفضل مال غالبًا هو الجنيه التالي على قناة ثانية، لا الأولى." },
    },
    where: { en: "Every ad recommendation. The \"response curve\" in the flow page is exactly this shape.", ar: "في كل توصية إعلانية. و«منحنى الاستجابة» في صفحة المسار هو هذا الشكل تمامًا." },
    watch: { en: "Past a point, more spend only costs money. A channel you have never used has no curve yet, so its return is an estimate to test first.", ar: "بعد نقطة معينة، يكلّف الإنفاق الإضافي مالًا فقط. والقناة التي لم تستخدمها من قبل ليس لها منحنى بعد، فعائدها تقدير يُختبر أولًا." },
    model: { id: "hill", label: { en: "The curve model", ar: "نموذج المنحنى" } },
  },
  {
    id: "break-even",
    part: 3,
    name: { en: "Break-even point", ar: "نقطة التعادل" },
    plain: { en: "How much you must sell before you stop losing money and start earning.", ar: "كم يجب أن تبيع قبل أن تتوقف عن الخسارة وتبدأ بالربح." },
    analogy: { en: "The moment a taxi's takings have paid for the day's fixed costs; every ride after that is profit.", ar: "اللحظة التي تغطي فيها حصيلة سيارة الأجرة تكاليف اليوم الثابتة؛ وكل مشوار بعدها ربح." },
    formula: { en: "break-even units = fixed costs ÷ (price − direct cost per unit)", ar: "وحدات التعادل = التكاليف الثابتة ÷ (السعر − التكلفة المباشرة للوحدة)" },
    example: {
      setup: { en: "A course costs students EGP 600. Materials and fees: 60 per student. Fixed costs (rent and instructor): 10,800 a month.", ar: "دورة سعرها 600 جنيه للطالب. الخامات والرسوم: 60 للطالب. والتكاليف الثابتة (إيجار ومحاضر): 10,800 شهريًا." },
      lines: [
        { en: "Each student leaves 600 − 60 = EGP 540 to cover fixed costs.", ar: "كل طالب يترك 600 − 60 = 540 جنيه لتغطية التكاليف الثابتة." },
        { en: "10,800 ÷ 540 = 20 students.", ar: "10,800 ÷ 540 = 20 طالبًا." },
        { en: "If rent rises and fixed costs become 13,500: 13,500 ÷ 540 = 25 students.", ar: "إذا ارتفع الإيجار وأصبحت التكاليف الثابتة 13,500: 13,500 ÷ 540 = 25 طالبًا." },
      ],
      result: { en: "The course needs 20 students a month to break even.", ar: "تحتاج الدورة 20 طالبًا شهريًا لتصل إلى التعادل." },
    },
    where: { en: "\"Should we open a second lab?\" on the flow page: \"Students to break even\" for each option.", ar: "سؤال «هل نفتح معملًا ثانيًا؟» في صفحة المسار: «الطلاب للوصول إلى التعادل» لكل خيار." },
    watch: { en: "Compare the break-even number with the demand you really expect. If you expect 18 and need 20, the site loses money every month.", ar: "قارن رقم التعادل بالطلب الذي تتوقعه فعلًا. إذا توقعت 18 وتحتاج 20، فالموقع يخسر كل شهر." },
    model: { id: "dcf", label: { en: "How a new site is valued", ar: "كيف يُقيَّم موقع جديد" } },
  },
  {
    id: "elasticity",
    part: 3,
    name: { en: "Price elasticity", ar: "مرونة السعر" },
    plain: { en: "How much your sales fall when you raise the price. A small drop means customers don't mind; a big drop means they do.", ar: "كم تنخفض مبيعاتك عندما ترفع السعر. انخفاض صغير يعني أن العملاء لا يمانعون؛ وانخفاض كبير يعني أنهم يمانعون." },
    analogy: { en: "Bread versus a luxury watch: raise bread by 10% and people still buy; raise the watch and they wait for a sale.", ar: "الخبز مقابل ساعة فاخرة: ارفع الخبز 10% ويظل الناس يشترون؛ وارفع الساعة فينتظرون التخفيضات." },
    formula: { en: "elasticity = % change in units ÷ % change in price", ar: "المرونة = نسبة التغيّر في الوحدات ÷ نسبة التغيّر في السعر" },
    example: {
      setup: { en: "A product costs 100 and sells 1,000 a month. Direct cost is 40, so profit before fixed costs is (100 − 40) × 1,000 = 60,000. You raise the price 10% to 110.", ar: "منتج سعره 100 ويبيع 1,000 شهريًا. تكلفته المباشرة 40، فالربح قبل التكاليف الثابتة (100 − 40) × 1,000 = 60,000. ترفع السعر 10% إلى 110." },
      lines: [
        { en: "Elasticity −0.5 (units fall 5%): 950 units × (110 − 40) = 66,500. Profit +6,500.", ar: "مرونة −0.5 (تنخفض الوحدات 5%): 950 وحدة × (110 − 40) = 66,500. الربح +6,500." },
        { en: "Elasticity −2 (units fall 20%): 800 units × (110 − 40) = 56,000. Profit −4,000.", ar: "مرونة −2 (تنخفض الوحدات 20%): 800 وحدة × (110 − 40) = 56,000. الربح −4,000." },
      ],
      result: { en: "The same 10% increase gives +6,500 or −4,000. Knowing your elasticity decides whether to raise the price.", ar: "الزيادة نفسها 10% تعطي +6,500 أو −4,000. ومعرفة مرونتك هي ما يحسم رفع السعر من عدمه." },
    },
    where: { en: "\"Should I raise the course price?\" on the flow page, and the pricing decision in the Decision Room.", ar: "سؤال «هل أرفع سعر الدورة؟» في صفحة المسار، وقرار التسعير في غرفة القرار." },
    watch: { en: "Mashura starts from what is typical for your sector and learns from your own past price change. Without one, it says so and asks you to test first.", ar: "يبدأ مشورة مما هو معتاد في قطاعك ويتعلم من تغيير سعر سابق لديك. وبدونه يقول ذلك ويطلب منك التجربة أولًا." },
    model: { id: "elasticity", label: { en: "How elasticity is learned", ar: "كيف تُتعلّم المرونة" } },
  },
  {
    id: "payback",
    part: 3,
    name: { en: "Payback period", ar: "فترة الاسترداد" },
    plain: { en: "How many months until a spend has returned what it cost.", ar: "كم شهرًا حتى يسترد الإنفاق ما كلّفه." },
    analogy: { en: "Buying a taxi: the month when the rides have paid back the price of the car.", ar: "شراء سيارة أجرة: الشهر الذي تكون فيه المشاوير قد ردّت ثمن السيارة." },
    formula: { en: "payback months = cost to win the customer ÷ gross profit per customer per month", ar: "أشهر الاسترداد = تكلفة كسب العميل ÷ إجمالي ربح العميل شهريًا" },
    example: {
      setup: { en: "CAC is EGP 2,000. Each customer brings 500 of gross profit a month.", ar: "CAC يساوي 2,000 جنيه. وكل عميل يجلب 500 جنيه إجمالي ربح شهريًا." },
      lines: [{ en: "2,000 ÷ 500 = 4 months.", ar: "2,000 ÷ 500 = 4 أشهر." }, { en: "If customers typically leave after 3 months, the spend is never recovered.", ar: "إذا كان العملاء يغادرون عادةً بعد 3 أشهر، فلا يُسترد الإنفاق أبدًا." }],
      result: { en: "Payback: 4 months. It is good only if customers stay longer than that.", ar: "فترة الاسترداد: 4 أشهر. وهي جيدة فقط إذا بقي العملاء أطول من ذلك." },
    },
    where: { en: "Plan: payback month of each initiative; second-lab question: \"Chance it pays back\".", ar: "الخطة: شهر الاسترداد لكل مبادرة؛ وسؤال المعمل الثاني: «احتمال أن يسترد تكلفته»." },
    watch: { en: "Shorter is safer: money tied up for a long time is exposed to everything that can change.", ar: "الأقصر أكثر أمانًا: المال المحبوس لوقت طويل معرّض لكل ما قد يتغير." },
  },

  /* ---------------------------------------------------------------- part 4 */
  {
    id: "forecast",
    part: 4,
    name: { en: "Forecast", ar: "التوقع" },
    plain: { en: "The best guess of where a number will be in the coming months if nothing about the business changes.", ar: "أفضل تخمين لموقع رقم ما في الأشهر القادمة إذا لم يتغير شيء في النشاط." },
    analogy: { en: "The weather forecast: it extends what has been happening and says how sure it is. It doesn't know about a storm nobody has seen yet.", ar: "نشرة الطقس: تمدّ ما كان يحدث وتقول مدى ثقتها. ولا تعرف عن عاصفة لم يرها أحد بعد." },
    example: {
      setup: { en: "Revenue (K EGP) for the last six months: 170, 175, 180, 185, 190, 195.", ar: "الإيرادات (بالألف جنيه) لآخر ستة أشهر: 170، 175، 180، 185، 190، 195." },
      lines: [
        { en: "It rises about 5 a month, so a straight line gives 200 for next month.", ar: "ترتفع حوالي 5 كل شهر، فيعطي الخط المستقيم 200 للشهر القادم." },
        { en: "Mashura also tests simpler and more careful methods on your past months and uses the one that was closest.", ar: "ويختبر مشورة أيضًا طرقًا أبسط وأكثر حذرًا على أشهرك الماضية ويستخدم الأقرب إلى الواقع." },
      ],
      result: { en: "Forecast for next month: about EGP 200,000, shown with a range (next card).", ar: "توقع الشهر القادم: حوالي 200,000 جنيه، مع نطاق (البطاقة التالية)." },
    },
    where: { en: "Dashboard: the dashed line under each card, \"Forecast, next 3 months\".", ar: "لوحة التحكم: الخط المتقطع تحت كل بطاقة، «التوقع للأشهر الثلاثة القادمة»." },
    watch: { en: "A forecast says what happens if nothing changes. A price change, a new competitor or a campaign is not in it.", ar: "التوقع يقول ما سيحدث إن لم يتغير شيء. ولا يشمل تغيير سعر أو منافسًا جديدًا أو حملة." },
    model: { id: "forecast", label: { en: "How the forecast is chosen", ar: "كيف يُختار التوقع" } },
  },
  {
    id: "range",
    part: 4,
    name: { en: "Likely range (P10, P50, P90)", ar: "النطاق المرجّح (P10 وP50 وP90)" },
    plain: { en: "Instead of one number, a low case, a middle case and a high case. 8 times out of 10 the result lands between the low and the high.", ar: "بدلًا من رقم واحد: حالة منخفضة وحالة وسطى وحالة مرتفعة. وفي 8 مرات من 10 تقع النتيجة بين المنخفضة والمرتفعة." },
    analogy: { en: "\"Between 25 and 31 degrees tomorrow, most likely 28\" is more useful than \"28 degrees\".", ar: "«بين 25 و31 درجة غدًا، والأرجح 28» أفيد من «28 درجة»." },
    example: {
      setup: { en: "Mashura simulates next month's cash in many possible futures and sorts the results from worst to best.", ar: "يحاكي مشورة نقد الشهر القادم في عدة مستقبلات محتملة ويرتّب النتائج من الأسوأ إلى الأفضل." },
      lines: [
        { en: "P10 = 120,000: 1 future in 10 is worse than this.", ar: "P10 = 120,000: مستقبل واحد من كل 10 أسوأ من هذا." },
        { en: "P50 = 160,000: the middle; half are below, half above.", ar: "P50 = 160,000: الوسط؛ نصفها أدنى ونصفها أعلى." },
        { en: "P90 = 195,000: 1 future in 10 is better than this.", ar: "P90 = 195,000: مستقبل واحد من كل 10 أفضل من هذا." },
      ],
      result: { en: "Cash next month: most likely about 160,000, and 8 times in 10 between 120,000 and 195,000.", ar: "النقد الشهر القادم: الأرجح حوالي 160,000، وفي 8 مرات من 10 بين 120,000 و195,000." },
    },
    where: { en: "Everywhere you see a shaded band or \"likely\" in front of a number: dashboard charts, every recommendation, the Scenario Lab.", ar: "في كل مكان ترى فيه شريطًا مظللًا أو كلمة «المرجّح» أمام رقم: رسوم لوحة التحكم وكل توصية ومختبر السيناريوهات." },
    watch: { en: "A wide range doesn't mean the model is broken; it means the future is uncertain. Decide with the low end in mind, not only the middle.", ar: "النطاق الواسع لا يعني أن النموذج معطوب؛ بل يعني أن المستقبل غير مؤكد. قرّر وفي بالك الطرف الأدنى، لا الوسط فقط." },
    model: { id: "percentiles", label: { en: "How the percentiles are computed", ar: "كيف تُحسب الشرائح المئوية" } },
  },
  {
    id: "scenario",
    part: 4,
    name: { en: "Scenario (\"what if\")", ar: "السيناريو («ماذا لو»)" },
    plain: { en: "A trial of a change on paper, with the numbers, before you do it with real money.", ar: "تجربة لتغيير على الورق، بالأرقام، قبل أن تنفذه بمال حقيقي." },
    analogy: { en: "A flight simulator: you can crash it as many times as you like and nobody gets hurt.", ar: "جهاز محاكاة الطيران: يمكنك أن تحطمه مرات كثيرة ولا يتأذى أحد." },
    example: {
      setup: { en: "Cash today 340,000, cash floor 100,000. In the Scenario Lab you slide \"Meta ads\" up by 20,000 a month.", ar: "النقد اليوم 340,000 والحد الأدنى للنقد 100,000. في مختبر السيناريوهات تزيد «إعلانات ميتا» 20,000 شهريًا." },
      lines: [
        { en: "The 12-month cash line moves: the first months are lower because the ads are paid before the sales come.", ar: "يتحرك خط النقد لـ12 شهرًا: تنخفض الأشهر الأولى لأن الإعلانات تُدفع قبل أن تأتي المبيعات." },
        { en: "The floor line at 100,000 shows at once whether any month falls under it.", ar: "وخط الحد الأدنى عند 100,000 يُظهر فورًا إن كان أي شهر ينزل تحته." },
      ],
      result: { en: "You see the profit, the cash path and whether the floor holds, then decide. Nothing is committed.", ar: "ترى الربح ومسار النقد وهل يصمد الحد الأدنى، ثم تقرر. ولا يُنفَّذ أي شيء." },
    },
    where: { en: "Scenario Lab: sliders for ads, hires, price and more, with \"Take it to the board\".", ar: "مختبر السيناريوهات: منزلقات للإعلانات والتعيين والسعر وغيرها، مع «خذه إلى المجلس»." },
    watch: { en: "A scenario is only as good as the assumptions behind it. Change one thing at a time to see what moves the result.", ar: "السيناريو بجودة الافتراضات خلفه. غيّر شيئًا واحدًا في كل مرة لترى ما الذي يحرك النتيجة." },
  },
  {
    id: "confidence",
    part: 4,
    name: { en: "Recommended, Best estimate, Needs more input", ar: "موصى به، أفضل تقدير، يحتاج مدخلات" },
    plain: { en: "How firmly the board stands behind an answer. It is decided by code from the numbers, not by how sure the AI sounds.", ar: "مدى تمسك المجلس بالإجابة. ويحدده الكود من الأرقام، لا من مدى ثقة صوت الذكاء الاصطناعي." },
    analogy: { en: "A doctor saying \"do this\", \"this is likely the best choice, let's test it\" or \"I need more tests\".", ar: "طبيب يقول «افعل هذا»، أو «هذا غالبًا أفضل خيار، فلنجربه»، أو «أحتاج إلى فحوصات أكثر»." },
    example: {
      setup: { en: "The board compares options over thousands of simulated futures.", ar: "يقارن المجلس الخيارات عبر آلاف المستقبلات المحاكاة." },
      lines: [
        { en: "Recommended: the leading option beats today's plan in at least 80% of simulations, no cash floor rule is broken and no serious objection is left open.", ar: "موصى به: الخيار الأول يتفوق على الخطة الحالية في 80% من المحاكاة على الأقل، ولا تُكسر قاعدة الحد الأدنى للنقد، ولا يبقى اعتراض جدي مفتوح." },
        { en: "Best estimate: the leading option looks good but it wins in fewer than 80% of simulations, or it uses a channel you've never tried, or the top two options are almost tied.", ar: "أفضل تقدير: الخيار الأول يبدو جيدًا لكنه يفوز في أقل من 80% من المحاكاة، أو يستخدم قناة لم تجربها، أو أن أول خيارين متقاربان جدًا." },
        { en: "Needs more input: no option beats today's plan, or none respects the cash floor, or a serious objection has no answer.", ar: "يحتاج مدخلات: لا خيار يتفوق على الخطة الحالية، أو لا خيار يحترم الحد الأدنى للنقد، أو اعتراض جدي بلا إجابة." },
      ],
      result: { en: "\"Best estimate\" is not a failure: it means \"test it small first\". The reason is always written next to the label.", ar: "«أفضل تقدير» ليس فشلًا: معناه «جرّبه على نطاق صغير أولًا». والسبب مكتوب دائمًا بجانب الوسم." },
    },
    where: { en: "The badge on every recommendation and decision, with its reason underneath.", ar: "الوسم على كل توصية وقرار، وتحته السبب." },
    watch: { en: "Don't read \"Best estimate\" as \"don't do it\". Read the reason: often it just asks for a small test or one missing figure.", ar: "لا تقرأ «أفضل تقدير» على أنه «لا تفعل». اقرأ السبب: غالبًا يطلب فقط تجربة صغيرة أو رقمًا ناقصًا." },
  },
  {
    id: "assumption",
    part: 4,
    name: { en: "Assumption", ar: "الافتراض" },
    plain: { en: "A number Mashura doesn't have from your books, so it uses a typical value and tells you so.", ar: "رقم لا يملكه مشورة من دفاترك، فيستخدم قيمة معتادة ويخبرك بذلك." },
    analogy: { en: "Estimating a trip's time from the usual traffic until you tell it today's route.", ar: "تقدير زمن رحلة من الزحام المعتاد إلى أن تخبره بطريق اليوم." },
    example: {
      setup: { en: "Mashura doesn't know what share of your sales come from ads, so it starts with a typical figure, say 40% (illustrative).", ar: "لا يعرف مشورة أي نسبة من مبيعاتك تأتي من الإعلانات، فيبدأ بقيمة معتادة، لنقل 40% (توضيحية)." },
      lines: [{ en: "You enter your own figure: 70%.", ar: "تدخل رقمك أنت: 70%." }, { en: "The ad effect is recomputed from your number, the range gets tighter, and the label changes from a typical value to \"your figure\".", ar: "يُعاد حساب أثر الإعلان من رقمك، ويضيق النطاق، ويتغير الوسم من قيمة معتادة إلى «رقمك»." }],
      result: { en: "The more of your own numbers you give, the more the answer is about your company and not about companies in general.", ar: "كلما أعطيت أرقامك أكثر، صارت الإجابة عن شركتك أنت لا عن الشركات عمومًا." },
    },
    where: { en: "\"Before the board meets\" in the Decision Room, Settings, and the assumptions listed with every decision.", ar: "«قبل أن يجتمع المجلس» في غرفة القرار، والإعدادات، والافتراضات المدرجة مع كل قرار." },
    watch: { en: "An assumption is not a lie, but it is not evidence either. Update the ones that matter most first.", ar: "الافتراض ليس كذبة، لكنه ليس دليلًا أيضًا. حدّث الأهم منها أولًا." },
  },
];
