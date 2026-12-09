/**
 * Content for /flow/models: every model the engine uses, explained for someone learning it.
 * Each text is written in English and Arabic; the page picks one by the language switch.
 * Worked examples use small round numbers (thousands of EGP) and were checked by hand and in Python.
 * Parameters quoted (λ, α, priors, thresholds, N0 = 3, 22% a year) match backend/core.
 */
import type { AgentId } from "./types";

export type L = { en: string; ar: string };

export type Part = { n: number; title: L; intro: L };

export type Model = {
  id: string;
  part: number;
  name: L;
  /** One sentence: what it answers. */
  plain: L;
  analogy: L;
  steps: L[];
  formula?: string;
  example: { setup: L; lines: L[]; result: L };
  uses: { who: AgentId; why: L }[];
  where: L;
  limits: L;
};

export const ROLE_AR: Partial<Record<AgentId, string>> = {
  chair: "الرئيس",
  cfo: "المدير المالي",
  cmo: "مدير التسويق",
  cso: "مدير المبيعات",
  coo: "مدير العمليات",
  chro: "مدير الموارد البشرية",
  cpo: "مدير المنتج",
  risk: "مدير المخاطر",
  quant: "المحلل الكمي",
  challenger: "المعارِض",
};

export const PARTS: Part[] = [
  { n: 1, title: { en: "Reading your numbers", ar: "قراءة أرقامك" }, intro: { en: "Before any advice: what is normal for your company, and where is it heading?", ar: "قبل أي نصيحة: ما الطبيعي لشركتك، وإلى أين تتجه؟" } },
  { n: 2, title: { en: "How money turns into results", ar: "كيف يتحول المال إلى نتائج" }, intro: { en: "What one more pound of ads, one more hire or one more pound of price actually does.", ar: "ماذا يفعل فعلًا جنيه إضافي في الإعلان، أو موظف جديد، أو جنيه إضافي في السعر." } },
  { n: 3, title: { en: "Living with uncertainty", ar: "التعامل مع عدم اليقين" }, intro: { en: "Nobody knows the future, so the board shows a range of futures instead of one guess.", ar: "لا أحد يعرف المستقبل، لذلك يعرض المجلس مدى من الاحتمالات بدل تخمين واحد." } },
  { n: 4, title: { en: "Choosing the best option", ar: "اختيار أفضل خيار" }, intro: { en: "Given the curves and the uncertainty, which choice is best and still safe?", ar: "بعد معرفة المنحنيات وعدم اليقين: أي خيار هو الأفضل ويظل آمنًا؟" } },
  { n: 5, title: { en: "Learning and trust", ar: "التعلّم والثقة" }, intro: { en: "Checking the advice against what really happened, and keeping the AI honest.", ar: "مقارنة النصيحة بما حدث فعلًا، وإبقاء الذكاء الاصطناعي صادقًا." } },
];

export const MODELS: Model[] = [
  /* ---------------------------------------------------------------- part 1 */
  {
    id: "forecast",
    part: 1,
    name: { en: "Forecasting with backtest selection", ar: "التنبؤ مع اختيار النموذج بالاختبار الرجعي" },
    plain: { en: "Where will revenue, costs and cash be in the next months if nothing changes?", ar: "أين ستكون الإيرادات والتكاليف والنقد في الأشهر القادمة إذا لم يتغير شيء؟" },
    analogy: { en: "Like trying three weather forecasters on last month's weather and keeping the one who was closest.", ar: "مثل تجربة ثلاثة متنبئين بالطقس على طقس الشهر الماضي والاحتفاظ بأقربهم للصواب." },
    steps: [
      { en: "Four candidates: \"same as last month\" (the simple guess), a straight-line trend, a damped trend (Holt) that flattens over time, and, with 24+ months of data, a seasonal model (Holt–Winters).", ar: "أربعة مرشحين: «مثل الشهر الماضي» (التخمين البسيط)، وخط اتجاه مستقيم، واتجاه مُخمَّد (هولت) يتباطأ مع الوقت، ومع 24 شهرًا أو أكثر نموذج موسمي (هولت–وينترز)." },
      { en: "Hide recent months again and again (up to 24 back-tests), let each candidate predict the next 1 to 3 months, and measure how far off it was.", ar: "نُخفي آخر الأشهر مرة بعد مرة (حتى 24 اختبارًا رجعيًا)، ونطلب من كل مرشح أن يتنبأ بالشهر التالي حتى ثلاثة أشهر، ونقيس مقدار خطئه." },
      { en: "A more complex model must beat the simpler one by at least 5%; otherwise the simpler one is kept, even if that is the simple guess.", ar: "يجب أن يتفوق النموذج الأعقد على الأبسط بنسبة 5% على الأقل؛ وإلا يبقى الأبسط، حتى لو كان التخمين البسيط." },
      { en: "The range comes from the back-test misses, not from how well the model fits the past: 85% of its past misses for that many months ahead fit inside it. A later month's range is never narrower than an earlier one.", ar: "النطاق يأتي من أخطاء الاختبارات الرجعية، لا من مدى ملاءمة النموذج للماضي: 85% من أخطائه السابقة لنفس عدد الأشهر القادمة تقع داخله. ونطاق الشهر الأبعد لا يكون أضيق من الأقرب." },
    ],
    formula: "error % = |actual − predicted| ÷ actual     range = forecast ± (85th percentile of past error %)",
    example: {
      setup: { en: "A clinic's revenue (K EGP) for the last six months: 400, 420, 430, 455, 470, 480.", ar: "إيرادات عيادة (بالألف جنيه) لآخر ستة أشهر: 400، 420، 430، 455، 470، 480." },
      lines: [
        { en: "Each model sees the first three months only and predicts the last three.", ar: "كل نموذج يرى أول ثلاثة أشهر فقط ويتنبأ بالثلاثة الأخيرة." },
        { en: "Same as last month (430 three times): off by 38K a month on average. Straight line: off by 18K. Damped trend: off by 11K.", ar: "مثل الشهر الماضي (430 ثلاث مرات): أخطأ بمتوسط 38 ألفًا شهريًا. الخط المستقيم: أخطأ بـ 18 ألفًا. الاتجاه المُخمَّد: أخطأ بـ 11 ألفًا." },
        { en: "Fewer than 24 months, so the seasonal model doesn't compete.", ar: "البيانات أقل من 24 شهرًا، لذا لا يدخل النموذج الموسمي المنافسة." },
        { en: "Say the damped trend forecasts 490K for next month and 85% of its past one-month misses were within 3%: the range is about 475K to 505K.", ar: "لنفترض أن الاتجاه المُخمَّد يتوقع 490 ألفًا للشهر القادم، و85% من أخطائه السابقة لشهر واحد كانت ضمن 3%: النطاق تقريبًا من 475 إلى 505 آلاف." },
      ],
      result: { en: "The damped trend and its range are used for the dashboard forecast and the report.", ar: "يُستخدم الاتجاه المُخمَّد ونطاقه لتوقعات لوحة التحكم والتقرير." },
    },
    uses: [
      { who: "cfo", why: { en: "Plans cash: when does money get tight if nothing changes?", ar: "يخطط للنقد: متى تضيق السيولة إذا لم يتغير شيء؟" } },
      { who: "coo", why: { en: "Sees whether demand will outgrow capacity.", ar: "يرى هل سيتجاوز الطلب الطاقة التشغيلية." } },
      { who: "chair", why: { en: "The forecast under each KPI on the dashboard.", ar: "التوقع أسفل كل مؤشر في لوحة التحكم." } },
    ],
    where: { en: "Dashboard (forecast under each number), monthly close (\"outside the range its trend predicted\"), board report.", ar: "لوحة التحكم (التوقع أسفل كل رقم)، الإغلاق الشهري («خارج النطاق الذي توقعه اتجاهه»)، تقرير المجلس." },
    limits: { en: "It only extends the past. A new competitor or a price change isn't in the history, so it can't see it coming.", ar: "هو يمدّ الماضي فقط. منافس جديد أو تغيير سعر غير موجود في التاريخ، فلا يستطيع توقعه." },
  },
  {
    id: "mad",
    part: 1,
    name: { en: "Robust outlier check (trend + MAD)", ar: "كشف القيم الشاذة المتين (الاتجاه + MAD)" },
    plain: { en: "Is one of your months so unusual that it's probably a typo or a one-off?", ar: "هل أحد أشهرك غير عادي لدرجة أنه غالبًا خطأ إدخال أو حدث استثنائي؟" },
    analogy: { en: "Judging a child's height against the growth chart for their age, not against last year's height, and by the middle of the class, not the average, so one giant doesn't change what \"tall\" means.", ar: "مثل الحكم على طول طفل بمقارنته بمنحنى النمو لعمره، لا بطوله في العام الماضي، وبوسط الفصل لا بمتوسطه، حتى لا يغيّر طالب عملاق معنى «طويل»." },
    steps: [
      { en: "Draw a robust trend line through the months (Theil–Sen): its slope is the median of the slopes between every pair of months, so one bad month can't bend it.", ar: "ارسم خط اتجاه متينًا عبر الأشهر (ثايل–سين): ميله هو وسيط الميول بين كل زوج من الأشهر، فلا يستطيع شهر خاطئ واحد أن يحنيه." },
      { en: "For every month, take what is left after the line. The typical leftover is the MAD (median absolute deviation).", ar: "لكل شهر، خذ ما يتبقى بعد الخط. المتبقي المعتاد هو الـ MAD (وسيط الانحراف المطلق)." },
      { en: "A month whose leftover is more than 4 MADs from the typical one is flagged. Steady growth leaves small leftovers, so a growing business no longer looks unusual.", ar: "أي شهر يبعد متبقيه أكثر من 4 أضعاف الـ MAD عن المعتاد يُعلَّم. النمو المنتظم يترك متبقيات صغيرة، فلم تعد الشركة النامية تبدو غير عادية." },
    ],
    formula: "leftover = month − trend line     score = |leftover − median leftover| ÷ MAD     flag if score > 4",
    example: {
      setup: { en: "Revenue (K EGP) of a growing shop: 400, 425, 435, 470, 475, 510, and then 5,200 (an extra zero typed on 520?).", ar: "إيرادات متجر ينمو (بالألف جنيه): 400، 425، 435، 470، 475، 510، ثم 5,200 (صفر زائد على 520؟)." },
      lines: [
        { en: "Trend line: starts at 400 and rises about 23.3 a month.", ar: "خط الاتجاه: يبدأ من 400 ويرتفع حوالي 23.3 شهريًا." },
        { en: "Leftovers after the line: 0, 1.7, −11.7, 0, −18.3, −6.7 and 4,660. Typical leftover (MAD) = 6.7.", ar: "المتبقيات بعد الخط: 0، 1.7، −11.7، 0، −18.3، −6.7 و4,660. المتبقي المعتاد (MAD) = 6.7." },
        { en: "Score of 5,200: 4,660 ÷ 6.7 ≈ 699, far above 4. Every normal month scores under 3.", ar: "درجة 5,200: 4,660 ÷ 6.7 ≈ 699، أعلى بكثير من 4. كل شهر عادي درجته أقل من 3." },
        { en: "Measured from the median month instead, months far along a growth trend sit far from the median just because of the growth, which raised false alarms on growing businesses.", ar: "لو قيس البعد عن الشهر الوسيط بدلًا من ذلك، فإن الأشهر البعيدة على خط النمو تبتعد عن الوسيط بسبب النمو وحده، وهذا سبّب إنذارات خاطئة للشركات النامية." },
      ],
      result: { en: "Data Health flags the month and asks you to check it before the board uses it.", ar: "تعلّم صفحة سلامة البيانات هذا الشهر وتطلب مراجعته قبل أن يستخدمه المجلس." },
    },
    uses: [
      { who: "cfo", why: { en: "Won't plan on numbers that are probably wrong.", ar: "لا يخطط على أرقام غالبًا خاطئة." } },
      { who: "quant", why: { en: "Keeps one bad month from distorting every forecast.", ar: "يمنع شهرًا سيئًا واحدًا من إفساد كل التوقعات." } },
    ],
    where: { en: "Data Health (quality gates) and the data-fix panel.", ar: "سلامة البيانات (بوابات الجودة) ولوحة تصحيح البيانات." },
    limits: { en: "It says a month is unusual, not why. A real record month gets flagged too; you decide. With only 12 months, strong seasonal swings (Ramadan, summer) can still look unusual.", ar: "يقول إن الشهر غير عادي، لا لماذا. الشهر القياسي الحقيقي يُعلَّم أيضًا؛ والقرار لك. ومع 12 شهرًا فقط، قد تبدو التقلبات الموسمية القوية (رمضان، الصيف) غير عادية." },
  },

  /* ---------------------------------------------------------------- part 2 */
  {
    id: "hill",
    part: 2,
    name: { en: "Response curve with adstock (Hill)", ar: "منحنى الاستجابة مع الأثر المتراكم (هِل)" },
    plain: { en: "How much gross profit does each extra pound of advertising bring, and when does it stop paying?", ar: "كم ربحًا إجماليًا يجلب كل جنيه إضافي في الإعلان، ومتى يتوقف عن أن يكون مربحًا؟" },
    analogy: { en: "Watering a plant: the first glasses help a lot, later ones less, and at some point you're just flooding the pot. Yesterday's water is still in the soil (adstock).", ar: "مثل سقي نبتة: الأكواب الأولى تفيد كثيرًا، والتالية أقل، ثم تصبح مجرد إغراق للأصيص. وماء الأمس ما زال في التربة (الأثر المتراكم)." },
    steps: [
      { en: "Adstock: part of last month's ad effect carries into this month (Meta keeps 30%, λ = 0.3).", ar: "الأثر المتراكم: جزء من أثر إعلان الشهر الماضي ينتقل لهذا الشهر (ميتا تحتفظ بـ 30%، λ = 0.3)." },
      { en: "Saturation: profit rises with adstock but flattens. M is the ceiling, k is the spend that reaches half of it.", ar: "التشبّع: الربح يرتفع مع الأثر المتراكم لكنه يتسطح. M هو السقف، وk هو الإنفاق الذي يصل لنصفه." },
      { en: "The useful number is the slope: profit from the next pound. Below 1, that pound loses money.", ar: "الرقم المهم هو الميل: ربح الجنيه التالي. إذا كان أقل من 1 فهذا الجنيه يخسر." },
    ],
    formula: "a_t = spend_t + λ·a_{t−1}        gross profit = M · a^α ÷ (a^α + k^α)",
    example: {
      setup: { en: "A Meta channel with ceiling M = 200K, half point k = 100K, α = 1 (to keep it simple; the engine uses 0.9), λ = 0.3.", ar: "قناة ميتا بسقف M = 200 ألف، ونقطة النصف k = 100 ألف، وα = 1 (للتبسيط؛ المحرك يستخدم 0.9)، وλ = 0.3." },
      lines: [
        { en: "Spend 50K a month: steady adstock = 50 ÷ 0.7 = 71.4K → profit = 200 × 71.4 ÷ 171.4 = 83.3K.", ar: "إنفاق 50 ألفًا شهريًا: الأثر المستقر = 50 ÷ 0.7 = 71.4 ألف ← الربح = 200 × 71.4 ÷ 171.4 = 83.3 ألف." },
        { en: "Spend 100K a month: adstock = 142.9K → profit = 200 × 142.9 ÷ 242.9 = 117.6K.", ar: "إنفاق 100 ألف شهريًا: الأثر = 142.9 ألف ← الربح = 200 × 142.9 ÷ 242.9 = 117.6 ألف." },
        { en: "Doubling costs 50K more but brings only 34.3K more profit: −15.7K a month.", ar: "المضاعفة تكلف 50 ألفًا إضافية لكنها تجلب 34.3 ألف ربح إضافي فقط: خسارة 15.7 ألف شهريًا." },
      ],
      result: { en: "\"Spend more on Meta\" sounds right but loses money here. The extra budget should go to a channel with room to grow.", ar: "«أنفق أكثر على ميتا» تبدو صحيحة لكنها تخسر هنا. يجب أن تذهب الميزانية الإضافية لقناة لديها مجال للنمو." },
    },
    uses: [
      { who: "cmo", why: { en: "Every channel budget change is judged on this curve.", ar: "كل تغيير في ميزانية قناة يُحكم عليه بهذا المنحنى." } },
      { who: "cfo", why: { en: "Sees which ad money is profit and which is waste.", ar: "يرى أي مال إعلاني ربح وأيه هدر." } },
    ],
    where: { en: "Decision Room (budget questions), Scenario Lab sliders, the flow page, Question 1.", ar: "غرفة القرار (أسئلة الميزانية)، أشرطة معمل السيناريوهات، صفحة المسار، السؤال 1." },
    limits: { en: "A channel you've never used has no history, so its curve is an estimate sized to your company. The board suggests a small test first.", ar: "القناة التي لم تستخدمها لا تاريخ لها، فمنحناها تقدير بحجم شركتك. لذلك يقترح المجلس تجربة صغيرة أولًا." },
  },
  {
    id: "ramp",
    part: 2,
    name: { en: "Hiring ramp and capacity", ar: "منحنى إنتاجية الموظف الجديد والطاقة" },
    plain: { en: "When does a new salesperson start paying for themselves?", ar: "متى يبدأ موظف المبيعات الجديد في تغطية تكلفته؟" },
    analogy: { en: "A new driver: first you pay for the licence, then they drive slowly, and only after a few months at full speed.", ar: "مثل سائق جديد: تدفع أولًا ثمن الرخصة، ثم يقود ببطء، ولا يصل للسرعة الكاملة إلا بعد أشهر." },
    steps: [
      { en: "Month 1 is spent hiring: cost, no output.", ar: "الشهر الأول للتوظيف: تكلفة بلا إنتاج." },
      { en: "Then output grows in a straight line until full productivity (default 4 months, an assumption you can edit).", ar: "ثم يزيد الإنتاج خطيًا حتى الإنتاجية الكاملة (افتراضيًا 4 أشهر، وهو افتراض يمكنك تعديله)." },
      { en: "Each extra rep adds a bit less (80% of the previous), and outbound spend is capped by how much the team can handle.", ar: "كل موظف إضافي يضيف أقل قليلًا (80% من سابقه)، والإنفاق على البيع المباشر محدود بما يستطيع الفريق استيعابه." },
    ],
    formula: "productivity_t = min(1, (t − 1) ÷ ramp months)      net_t = gp × productivity_t − salary",
    example: {
      setup: { en: "One rep: 60K gross profit a month at full speed, 25K salary, 20K to hire, 4-month ramp.", ar: "موظف واحد: 60 ألف ربح إجمالي شهريًا بالسرعة الكاملة، وراتب 25 ألفًا، و20 ألفًا تكلفة التوظيف، وفترة وصول 4 أشهر." },
      lines: [
        { en: "Month 1: 0 − 25 − 20 = −45K. Month 2: 15 − 25 = −10K. Month 3: +5K. Month 4: +20K.", ar: "الشهر 1: 0 − 25 − 20 = −45 ألف. الشهر 2: 15 − 25 = −10 آلاف. الشهر 3: +5 آلاف. الشهر 4: +20 ألفًا." },
        { en: "Running total: −45, −55, −50, −30, then +5 in month 5.", ar: "المجموع التراكمي: −45، −55، −50، −30، ثم +5 في الشهر 5." },
        { en: "From month 5 each month adds 35K.", ar: "من الشهر 5 يضيف كل شهر 35 ألفًا." },
      ],
      result: { en: "Pays back in month 5 and adds 250K over 12 months. The cash dip of −55K in month 2 is what the CFO checks against the cash floor.", ar: "يسترد تكلفته في الشهر 5 ويضيف 250 ألفًا خلال 12 شهرًا. انخفاض النقد بـ −55 ألفًا في الشهر 2 هو ما يقارنه المدير المالي بالحد الأدنى للنقد." },
    },
    uses: [
      { who: "cso", why: { en: "Proposes how many reps to hire.", ar: "يقترح عدد موظفي المبيعات المطلوب توظيفهم." } },
      { who: "chro", why: { en: "Owns the ramp time and hiring cost assumptions.", ar: "يملك افتراضات مدة الوصول للإنتاجية وتكلفة التوظيف." } },
      { who: "cfo", why: { en: "Checks the early cash dip.", ar: "يراجع انخفاض النقد في البداية." } },
    ],
    where: { en: "Decision Room (hiring questions), Scenario Lab, Plan.", ar: "غرفة القرار (أسئلة التوظيف)، معمل السيناريوهات، الخطة." },
    limits: { en: "It models a role, not a person. A great or weak hire is outside the model; the range covers part of it.", ar: "يمثّل دورًا وليس شخصًا. الموظف الممتاز أو الضعيف خارج النموذج؛ والنطاق يغطي جزءًا من ذلك." },
  },
  {
    id: "elasticity",
    part: 2,
    name: { en: "Price elasticity (arc elasticity)", ar: "مرونة السعر (المرونة القوسية)" },
    plain: { en: "If you raise the price by 10%, how many customers do you lose?", ar: "إذا رفعت السعر 10%، كم عميلًا ستخسر؟" },
    analogy: { en: "How hard customers push back when you push the price.", ar: "مدى قوة رد فعل العملاء عندما تضغط على السعر." },
    steps: [
      { en: "Look at a past price change: % change in units sold ÷ % change in price, each measured against the average of the old and new values (so going up or down gives the same answer).", ar: "انظر إلى تغيير سعر سابق: نسبة تغيّر الوحدات المباعة ÷ نسبة تغيّر السعر، وكل نسبة تُقاس من متوسط القيمتين القديمة والجديدة (فيعطي الصعود والهبوط نفس الإجابة)." },
      { en: "Around −0.5: customers barely react. Around −2: they react strongly.", ar: "حوالي −0.5: العملاء بالكاد يتفاعلون. حوالي −2: يتفاعلون بقوة." },
      { en: "Beyond −1, a price rise loses more volume than it gains in price.", ar: "إذا تجاوزت −1، فرفع السعر يخسر حجمًا أكثر مما يكسب في السعر." },
    ],
    formula: "elasticity = (Δunits ÷ average units) ÷ (Δprice ÷ average price)",
    example: {
      setup: { en: "Last year a course went from 500 to 600 EGP (+20%); enrolments went from 200 to 156 (−22%).", ar: "العام الماضي ارتفع سعر دورة من 500 إلى 600 جنيه (+20%)؛ والتسجيلات انخفضت من 200 إلى 156 (−22%)." },
      lines: [
        { en: "Units: −44 ÷ 178 (average of 200 and 156) = −24.7%. Price: +100 ÷ 550 (average of 500 and 600) = +18.2%.", ar: "الوحدات: −44 ÷ 178 (متوسط 200 و156) = −24.7%. السعر: +100 ÷ 550 (متوسط 500 و600) = +18.2%." },
        { en: "Elasticity = −24.7% ÷ +18.2% = −1.36.", ar: "المرونة = −24.7% ÷ +18.2% = −1.36." },
        { en: "Revenue before: 500 × 200 = 100K. After: 600 × 156 = 93.6K.", ar: "الإيراد قبل: 500 × 200 = 100 ألف. بعد: 600 × 156 = 93.6 ألف." },
      ],
      result: { en: "One price change is thin evidence, so it's combined with what's typical (next model) before it decides anything.", ar: "تغيير سعر واحد دليل ضعيف، لذلك يُدمج مع ما هو معتاد (النموذج التالي) قبل أن يُبنى عليه قرار." },
    },
    uses: [
      { who: "cfo", why: { en: "Owns margin: the price decides it.", ar: "يملك الهامش: والسعر هو ما يحدده." } },
      { who: "cmo", why: { en: "Knows how price-sensitive your customers are.", ar: "يعرف مدى حساسية عملائك للسعر." } },
      { who: "cso", why: { en: "Hears customers push back in deals.", ar: "يسمع اعتراض العملاء في الصفقات." } },
    ],
    where: { en: "Decision Room (pricing questions), the flow page, Question 2.", ar: "غرفة القرار (أسئلة التسعير)، صفحة المسار، السؤال 2." },
    limits: { en: "Other things changed at the same time (season, a competitor), and the formula blames all of it on price.", ar: "أشياء أخرى تغيرت في نفس الوقت (الموسم، منافس)، والمعادلة تنسب كل ذلك للسعر." },
  },

  /* ---------------------------------------------------------------- part 3 */
  {
    id: "bayes",
    part: 3,
    name: { en: "Bayesian updating", ar: "التحديث البايزي" },
    plain: { en: "How do you combine \"what's usually true\" with \"what your own data says\"?", ar: "كيف تجمع بين «ما هو صحيح عادةً» و«ما تقوله بياناتك أنت»؟" },
    analogy: { en: "A new doctor in town: you start with the average rating of doctors, then move toward your own experience as you visit more.", ar: "طبيب جديد في المدينة: تبدأ بالتقييم المتوسط للأطباء، ثم تقترب من تجربتك الخاصة كلما زرته أكثر." },
    steps: [
      { en: "Prior: what is typical, with how sure we are (a spread).", ar: "المعرفة المسبقة: ما هو معتاد، مع مقدار ثقتنا (انتشار)." },
      { en: "Your data: what your history shows, with its own spread.", ar: "بياناتك: ما يظهره تاريخك، مع انتشاره الخاص." },
      { en: "The result is a weighted average: the surer source gets more weight (weight = 1 ÷ spread²).", ar: "النتيجة متوسط مرجّح: المصدر الأكثر ثقة يأخذ وزنًا أكبر (الوزن = 1 ÷ الانتشار²)." },
    ],
    formula: "posterior = (prior × w₁ + data × w₂) ÷ (w₁ + w₂),   w = 1 ÷ spread²",
    example: {
      setup: { en: "Ride-hailing fee: the sector's typical price sensitivity is −1.6 ± 0.5. One past fee change said −0.91, but rides swing about 8% a month on their own and the fee moved only 9.5%, so that observation is uncertain by ± 8% × 1.41 ÷ 9.5% = ± 1.18.", ar: "عمولة تطبيق مشاوير: حساسية السعر المعتادة في القطاع −1.6 ± 0.5. تغيير سابق واحد في العمولة قال −0.91، لكن المشاوير تتذبذب نحو 8% شهريًا من تلقاء نفسها والعمولة تغيّرت 9.5% فقط، لذا عدم اليقين في هذه الملاحظة ± 8% × 1.41 ÷ 9.5% = ± 1.18." },
      lines: [
        { en: "Weights: 1 ÷ 0.5² = 4 for the sector, 1 ÷ 1.18² = 0.72 for the one observation.", ar: "الأوزان: 1 ÷ 0.5² = 4 للقطاع، و1 ÷ 1.18² = 0.72 للملاحظة الواحدة." },
        { en: "Combined: (−1.6 × 4 + −0.91 × 0.72) ÷ 4.72 = −1.50.", ar: "المدمج: (−1.6 × 4 + −0.91 × 0.72) ÷ 4.72 = −1.50." },
        { en: "New spread: 1 ÷ √4.72 = ± 0.46.", ar: "الانتشار الجديد: 1 ÷ √4.72 = ± 0.46." },
      ],
      result: { en: "The board uses −1.50 ± 0.46, close to the true −1.7 in our test. Before this fix the observation got a fixed ± 0.5, the estimate came out −0.95, and a losing fee rise was labelled Recommended.", ar: "يستخدم المجلس −1.50 ± 0.46، قريبًا من القيمة الحقيقية −1.7 في اختبارنا. قبل هذا الإصلاح كانت الملاحظة تأخذ ± 0.5 ثابتة، فخرج التقدير −0.95، ووُصفت زيادة خاسرة في العمولة بأنها «موصى بها»." },
    },
    uses: [
      { who: "quant", why: { en: "Every estimate that mixes benchmarks with your history.", ar: "كل تقدير يمزج المعايير العامة بتاريخك." } },
      { who: "cfo", why: { en: "Pricing: how much to trust one past price change.", ar: "التسعير: إلى أي حد يُوثق بتغيير سعر سابق واحد." } },
    ],
    where: { en: "Pricing questions, and the learning loop (Part 5).", ar: "أسئلة التسعير، وحلقة التعلم (الجزء 5)." },
    limits: { en: "If the sector prior is wrong for your business (a trading app is more price-sensitive than payments in general), it pulls the answer the wrong way until you have more history; that is why big price moves are tested first.", ar: "إذا كانت المعرفة المسبقة للقطاع خاطئة لنشاطك (تطبيق تداول أكثر حساسية للسعر من خدمات الدفع عمومًا)، فستسحب الإجابة في الاتجاه الخطأ حتى يتوفر لديك تاريخ أطول؛ لهذا تُختبر تحركات السعر الكبيرة أولًا." },
  },
  {
    id: "montecarlo",
    part: 3,
    name: { en: "Monte Carlo simulation", ar: "محاكاة مونت كارلو" },
    plain: { en: "If the inputs are a bit better or worse than expected, what range of results could happen?", ar: "إذا كانت المدخلات أفضل أو أسوأ قليلًا من المتوقع، ما مدى النتائج الممكنة؟" },
    analogy: { en: "Playing the same month 10,000 times with slightly different luck each time.", ar: "مثل لعب نفس الشهر 10,000 مرة بحظ مختلف قليلًا في كل مرة." },
    steps: [
      { en: "Every uncertain input (ad response, rep productivity, ramp time…) gets a range instead of one number.", ar: "كل مدخل غير مؤكد (استجابة الإعلان، إنتاجية الموظف، مدة الوصول…) يأخذ نطاقًا بدل رقم واحد." },
      { en: "Draw one value of each, run the 12 months, record the result. Repeat 10,000 times.", ar: "اسحب قيمة لكل منها، وشغّل الأشهر الـ 12، وسجّل النتيجة. كرّر 10,000 مرة." },
      { en: "Paired draws: every option faces the same 10,000 futures, so differences come from the option, not luck. A fixed seed means the same question gives the same numbers.", ar: "سحوبات مقترنة: كل خيار يواجه نفس الـ 10,000 مستقبل، فالفرق يأتي من الخيار لا من الحظ. وبذرة ثابتة تعني أن نفس السؤال يعطي نفس الأرقام." },
    ],
    formula: "for i in 1…10,000:  draw inputs → simulate 12 months → result_i",
    example: {
      setup: { en: "Option: add 30K a month on Google. The response ceiling is uncertain: maybe 20% lower or higher than expected.", ar: "خيار: إضافة 30 ألفًا شهريًا على جوجل. سقف الاستجابة غير مؤكد: ربما أقل أو أعلى بـ 20% من المتوقع." },
      lines: [
        { en: "Future 1: ceiling −15% → 12-month gain +40K.", ar: "المستقبل 1: السقف −15% ← مكسب 12 شهرًا +40 ألفًا." },
        { en: "Future 2: ceiling +10% → +130K. Future 3: ceiling −25% → −20K.", ar: "المستقبل 2: السقف +10% ← +130 ألفًا. المستقبل 3: السقف −25% ← −20 ألفًا." },
        { en: "… 9,997 more. 8,600 of the 10,000 are positive.", ar: "… و9,997 أخرى. 8,600 من الـ 10,000 إيجابية." },
      ],
      result: { en: "\"86% chance it beats today's plan\", plus a likely range (next model).", ar: "«فرصة 86% أن يتفوق على الخطة الحالية»، مع نطاق مرجّح (النموذج التالي)." },
    },
    uses: [
      { who: "quant", why: { en: "Runs it for every option in every session.", ar: "يشغّله لكل خيار في كل جلسة." } },
      { who: "risk", why: { en: "Looks at the bad futures, not the average.", ar: "ينظر إلى المستقبلات السيئة، لا إلى المتوسط." } },
      { who: "cfo", why: { en: "The cash path in each future feeds the cash floor test.", ar: "مسار النقد في كل مستقبل يغذّي اختبار الحد الأدنى للنقد." } },
    ],
    where: { en: "Every range in the app: recommendations, Decision Room, Plan, Scenario Lab, report.", ar: "كل نطاق في التطبيق: التوصيات، غرفة القرار، الخطة، معمل السيناريوهات، التقرير." },
    limits: { en: "It only explores the uncertainty we told it about. A risk nobody listed isn't in any of the 10,000 futures.", ar: "يستكشف فقط عدم اليقين الذي أخبرناه به. خطر لم يذكره أحد غير موجود في أي من الـ 10,000 مستقبل." },
  },
  {
    id: "percentiles",
    part: 3,
    name: { en: "Likely range (P10, P50, P90)", ar: "النطاق المرجّح (P10 وP50 وP90)" },
    plain: { en: "How do you turn 10,000 results into three numbers a CEO can use?", ar: "كيف تحوّل 10,000 نتيجة إلى ثلاثة أرقام يستطيع المدير التنفيذي استخدامها؟" },
    analogy: { en: "Line up 10,000 runners by finish time and read three positions: near the back, the middle, near the front.", ar: "رتّب 10,000 عدّاء حسب زمن الوصول واقرأ ثلاثة مراكز: قرب المؤخرة، والمنتصف، وقرب المقدمة." },
    steps: [
      { en: "Sort the 10,000 results from worst to best.", ar: "رتّب النتائج الـ 10,000 من الأسوأ إلى الأفضل." },
      { en: "Result #1,000 is the low end (P10): 1 future in 10 is worse.", ar: "النتيجة رقم 1,000 هي الحد الأدنى (P10): مستقبل واحد من كل 10 أسوأ منها." },
      { en: "#5,000 is the best estimate (P50, the median). #9,000 is the high end (P90).", ar: "رقم 5,000 هو أفضل تقدير (P50، الوسيط). ورقم 9,000 هو الحد الأعلى (P90)." },
    ],
    formula: "P10 = result #1,000   P50 = #5,000   P90 = #9,000   (of 10,000 sorted)",
    example: {
      setup: { en: "The Google option from the previous model, sorted.", ar: "خيار جوجل من النموذج السابق، بعد الترتيب." },
      lines: [
        { en: "#1,000 = −5K, #5,000 = +75K, #9,000 = +150K.", ar: "رقم 1,000 = −5 آلاف، رقم 5,000 = +75 ألفًا، رقم 9,000 = +150 ألفًا." },
        { en: "Shown as: best estimate +75K, likely between −5K and +150K.", ar: "يُعرض هكذا: أفضل تقدير +75 ألفًا، والمرجّح بين −5 آلاف و+150 ألفًا." },
      ],
      result: { en: "A wide range that crosses zero is why some advice is labelled \"Best estimate\" instead of \"Recommended\".", ar: "النطاق الواسع الذي يعبر الصفر هو سبب وصف بعض النصائح بـ «أفضل تقدير» بدل «موصى به»." },
    },
    uses: [
      { who: "cfo", why: { en: "Reads the low end first: can we survive it?", ar: "يقرأ الحد الأدنى أولًا: هل يمكننا تحمّله؟" } },
      { who: "chair", why: { en: "Writes the decision with the range, never one bare number.", ar: "يكتب القرار مع النطاق، لا برقم واحد مجرد أبدًا." } },
      { who: "challenger", why: { en: "Attacks options whose range is too wide.", ar: "يهاجم الخيارات ذات النطاق الواسع جدًا." } },
    ],
    where: { en: "\"Likely range\" everywhere, the bands on charts, the tier label on each recommendation.", ar: "«النطاق المرجّح» في كل مكان، والأشرطة على الرسوم، وتصنيف كل توصية." },
    limits: { en: "1 future in 10 is still worse than the low end. The low end is not the worst case.", ar: "مستقبل واحد من كل 10 ما زال أسوأ من الحد الأدنى. الحد الأدنى ليس أسوأ الاحتمالات." },
  },
  {
    id: "tornado",
    part: 3,
    name: { en: "Sensitivity (tornado chart)", ar: "تحليل الحساسية (مخطط الإعصار)" },
    plain: { en: "Which assumption, if wrong, changes the answer the most?", ar: "أي افتراض، إن كان خاطئًا، يغيّر الإجابة أكثر؟" },
    analogy: { en: "Wiggling each leg of a table to find the one that makes it wobble.", ar: "مثل هزّ كل رجل من أرجل الطاولة لمعرفة أيها يجعلها تهتز." },
    steps: [
      { en: "Move one assumption from its low to its high value, keep the rest fixed, and record the result.", ar: "حرّك افتراضًا واحدًا من قيمته الدنيا إلى العليا، وثبّت الباقي، وسجّل النتيجة." },
      { en: "Each assumption moves across its own likely range, so a well-known one gets a short bar.", ar: "كل افتراض يتحرك داخل نطاقه المرجّح، فالافتراض المعروف جيدًا يأخذ شريطًا قصيرًا." },
      { en: "Sort by bar length: the longest bar is what to check first.", ar: "رتّب حسب طول الشريط: الأطول هو ما يجب التحقق منه أولًا." },
    ],
    example: {
      setup: { en: "A pricing decision, best estimate +60K.", ar: "قرار تسعير، أفضل تقدير +60 ألفًا." },
      lines: [
        { en: "Price sensitivity low → high: result moves from +110K to −20K (bar 130K).", ar: "حساسية السعر من الأدنى للأعلى: النتيجة تتحرك من +110 آلاف إلى −20 ألفًا (شريط 130 ألفًا)." },
        { en: "Unit cost low → high: +70K to +50K (bar 20K).", ar: "تكلفة الوحدة من الأدنى للأعلى: من +70 ألفًا إلى +50 ألفًا (شريط 20 ألفًا)." },
      ],
      result: { en: "Before deciding, test how customers react to price (a small pilot); unit cost barely matters.", ar: "قبل القرار، اختبر رد فعل العملاء على السعر (تجربة صغيرة)؛ تكلفة الوحدة بالكاد تؤثر." },
    },
    uses: [
      { who: "challenger", why: { en: "Uses the longest bar as the weakest assumption to attack.", ar: "يستخدم أطول شريط كأضعف افتراض يهاجمه." } },
      { who: "risk", why: { en: "Lists what would change the answer.", ar: "يذكر ما الذي قد يغيّر الإجابة." } },
    ],
    where: { en: "Decision Room (\"What would change the answer\"), decision package.", ar: "غرفة القرار («ما الذي قد يغيّر الإجابة»)، حزمة القرار." },
    limits: { en: "It moves one thing at a time. Two assumptions going wrong together can be worse than either bar shows.", ar: "يحرّك شيئًا واحدًا في كل مرة. خطأ افتراضين معًا قد يكون أسوأ مما يظهره أي شريط." },
  },

  /* ---------------------------------------------------------------- part 4 */
  {
    id: "milp",
    part: 4,
    name: { en: "Optimisation (mixed-integer linear program)", ar: "التحسين (البرمجة الخطية بالأعداد الصحيحة)" },
    plain: { en: "Of all possible budget splits and hiring plans, which one makes the most profit within your limits?", ar: "من بين كل توزيعات الميزانية وخطط التوظيف الممكنة، أيها يحقق أعلى ربح ضمن حدودك؟" },
    analogy: { en: "Filling a bag with the most valuable items that fit, except the solver checks every combination exactly instead of guessing.", ar: "مثل ملء حقيبة بأثمن الأشياء التي تتسع لها، إلا أن الحلّال يفحص كل التركيبات بدقة بدل التخمين." },
    steps: [
      { en: "Each curved response is cut into straight segments with falling returns (10 segments in the engine).", ar: "كل منحنى استجابة يُقسَّم إلى قطع مستقيمة بعوائد متناقصة (10 قطع في المحرك)." },
      { en: "Limits are written as rules: budget, cash above the floor every month, hires are whole people.", ar: "الحدود تُكتب كقواعد: الميزانية، والنقد فوق الحد الأدنى كل شهر، والتوظيف بأعداد صحيحة." },
      { en: "An exact solver (HiGHS) finds the plan with the highest profit over 12 months, discounted at 22% a year.", ar: "حلّال دقيق (HiGHS) يجد الخطة ذات أعلى ربح خلال 12 شهرًا، مخصومة بنسبة 22% سنويًا." },
    ],
    formula: "maximise Σ (return − spend)   subject to: budget, cash ≥ floor, hires ∈ {0, 1, 2, 3}",
    example: {
      setup: { en: "100K a month to split. Meta returns 1.8 per pound on the first 40K, then 1.1 on the next 40K. Google returns 1.5 on the first 30K, then 0.9.", ar: "100 ألف شهريًا للتوزيع. ميتا تعيد 1.8 لكل جنيه في أول 40 ألفًا، ثم 1.1 في الـ 40 ألفًا التالية. جوجل تعيد 1.5 في أول 30 ألفًا، ثم 0.9." },
      lines: [
        { en: "Fund segments from best return down: Meta first 40K (1.8), Google first 30K (1.5), then Meta's next segment (1.1) gets the remaining 30K.", ar: "موّل القطع من الأعلى عائدًا: أول 40 ألفًا لميتا (1.8)، ثم أول 30 ألفًا لجوجل (1.5)، ثم القطعة التالية لميتا (1.1) تأخذ الـ 30 ألفًا المتبقية." },
        { en: "Google's second segment (0.9) is never funded: each pound returns less than it costs.", ar: "القطعة الثانية لجوجل (0.9) لا تُموَّل أبدًا: كل جنيه يعيد أقل من تكلفته." },
        { en: "Profit: 40 × 0.8 + 30 × 0.5 + 30 × 0.1 = 50K a month.", ar: "الربح: 40 × 0.8 + 30 × 0.5 + 30 × 0.1 = 50 ألفًا شهريًا." },
      ],
      result: { en: "Meta 70K, Google 30K. With hires, 2.6 reps isn't allowed: the solver compares 2 and 3 exactly.", ar: "ميتا 70 ألفًا، جوجل 30 ألفًا. ومع التوظيف لا يُسمح بـ 2.6 موظف: الحلّال يقارن 2 و3 بدقة." },
    },
    uses: [
      { who: "quant", why: { en: "Builds and solves it from the advisors' proposals.", ar: "يبنيه ويحلّه من مقترحات المستشارين." } },
      { who: "cmo", why: { en: "Gets the best channel mix, not just \"more\" or \"less\".", ar: "يحصل على أفضل توزيع للقنوات، لا مجرد «أكثر» أو «أقل»." } },
      { who: "cso", why: { en: "Gets the right whole number of hires.", ar: "يحصل على العدد الصحيح المناسب من التعيينات." } },
      { who: "cfo", why: { en: "The cash floor it sets is a hard rule inside it.", ar: "الحد الأدنى للنقد الذي يضعه قاعدة صارمة بداخله." } },
    ],
    where: { en: "Decision Room (\"Solver's best mix\"), Scenario Lab presets, Plan.", ar: "غرفة القرار («أفضل توزيع من الحلّال»)، إعدادات معمل السيناريوهات الجاهزة، الخطة." },
    limits: { en: "It's only as good as the curves it's given. The AI can't change its ranking, which is the point.", ar: "جودته بقدر جودة المنحنيات المعطاة له. والذكاء الاصطناعي لا يستطيع تغيير ترتيبه، وهذا هو المقصود." },
  },
  {
    id: "shadow",
    part: 4,
    name: { en: "Shadow prices", ar: "أسعار الظل" },
    plain: { en: "How much more profit would you make if a limit were loosened a little?", ar: "كم ربحًا إضافيًا ستحقق لو خُفّف أحد القيود قليلًا؟" },
    analogy: { en: "The price you'd pay for one more hour in the day.", ar: "الثمن الذي ستدفعه مقابل ساعة إضافية في اليوم." },
    steps: [
      { en: "After solving, the solver reports for each limit how much profit one more unit of it is worth.", ar: "بعد الحل، يذكر الحلّال لكل قيد قيمة الربح من وحدة إضافية منه." },
      { en: "A limit that isn't reached is worth 0: loosening it changes nothing.", ar: "القيد غير المستنفد قيمته 0: تخفيفه لا يغيّر شيئًا." },
    ],
    formula: "shadow price = Δ profit ÷ Δ limit",
    example: {
      setup: { en: "The 100K budget from the previous example.", ar: "ميزانية الـ 100 ألف من المثال السابق." },
      lines: [
        { en: "The next pound would go to Meta's second segment, which returns 1.1.", ar: "الجنيه التالي سيذهب للقطعة الثانية لميتا، وعائدها 1.1." },
        { en: "So each extra pound of budget is worth 0.10 profit.", ar: "إذن كل جنيه إضافي في الميزانية يساوي 0.10 ربح." },
      ],
      result: { en: "Raising the budget by 10K adds about 1K a month. Worth a little, not a lot.", ar: "رفع الميزانية 10 آلاف يضيف حوالي ألف شهريًا. يستحق قليلًا، لا كثيرًا." },
    },
    uses: [
      { who: "cfo", why: { en: "Knows which limit (budget, cash floor) is really costing money.", ar: "يعرف أي قيد (الميزانية، الحد الأدنى للنقد) يكلّف المال فعلًا." } },
      { who: "chair", why: { en: "Explains which limit decided the answer.", ar: "يشرح أي قيد حسم الإجابة." } },
    ],
    where: { en: "Decision Room (\"binding\" limits on an option).", ar: "غرفة القرار (القيود «الحاكمة» على الخيار)." },
    limits: { en: "It holds for small changes. A big change moves you onto other segments with different prices.", ar: "يصح للتغييرات الصغيرة. التغيير الكبير ينقلك لقطع أخرى بأسعار مختلفة." },
  },
  {
    id: "chance",
    part: 4,
    name: { en: "Cash floor rule (chance constraint)", ar: "قاعدة الحد الأدنى للنقد (القيد الاحتمالي)" },
    plain: { en: "Could this plan push cash below your safety floor?", ar: "هل يمكن لهذه الخطة أن تدفع النقد تحت حد الأمان؟" },
    analogy: { en: "A bridge rated so that it holds in 9 storms out of 10, not just on a calm day.", ar: "مثل جسر مصمَّم ليصمد في 9 عواصف من كل 10، لا في يوم هادئ فقط." },
    steps: [
      { en: "In each of the 10,000 futures, follow cash month by month.", ar: "في كل من الـ 10,000 مستقبل، تابع النقد شهرًا بشهر." },
      { en: "Count the futures where cash goes below the floor in any month.", ar: "عُدّ المستقبلات التي ينزل فيها النقد تحت الحد في أي شهر." },
      { en: "More than 10%? The plan is not allowed. The solver re-runs with a tougher stress level until it holds.", ar: "أكثر من 10%؟ الخطة غير مسموحة. يعيد الحلّال التشغيل بمستوى ضغط أشد حتى تتحقق القاعدة." },
    ],
    formula: "share of futures with min(cash) < floor ≤ 10%",
    example: {
      setup: { en: "Floor 200K. Plan A: open a branch now. Plan B: same branch, 3 months later.", ar: "الحد 200 ألف. الخطة أ: فتح فرع الآن. الخطة ب: نفس الفرع بعد 3 أشهر." },
      lines: [
        { en: "Plan A: cash dips below 200K in 1,400 of 10,000 futures = 14%. Rejected.", ar: "الخطة أ: النقد ينزل تحت 200 ألف في 1,400 من 10,000 مستقبل = 14%. مرفوضة." },
        { en: "Plan B: 600 of 10,000 = 6%. Allowed.", ar: "الخطة ب: 600 من 10,000 = 6%. مسموحة." },
      ],
      result: { en: "The board recommends Plan B even if Plan A's best estimate is higher.", ar: "يوصي المجلس بالخطة ب حتى لو كان أفضل تقدير للخطة أ أعلى." },
    },
    uses: [
      { who: "cfo", why: { en: "Sets the floor and defends runway.", ar: "يضع الحد الأدنى ويدافع عن مدة بقاء النقد." } },
      { who: "risk", why: { en: "Owns liquidity risk.", ar: "يملك مخاطر السيولة." } },
    ],
    where: { en: "Every option's \"feasible\" check, Plan, the runway planner.", ar: "فحص «قابل للتنفيذ» لكل خيار، الخطة، مخطط مدة النقد." },
    limits: { en: "1 future in 10 may still breach the floor. Keep a buffer for that case.", ar: "مستقبل واحد من كل 10 قد يكسر الحد. احتفظ بهامش أمان لهذه الحالة." },
  },
  {
    id: "saa",
    part: 4,
    name: { en: "Choosing under uncertainty (sample average approximation)", ar: "الاختيار تحت عدم اليقين (تقريب متوسط العينات)" },
    plain: { en: "Which price is best on average across all the futures, not just in the most likely one?", ar: "أي سعر هو الأفضل في المتوسط عبر كل المستقبلات، لا في الأرجح فقط؟" },
    analogy: { en: "Picking the outfit that works in sun, rain and wind, not the perfect one for sun only.", ar: "مثل اختيار ملابس تناسب الشمس والمطر والرياح، لا الملابس المثالية للشمس فقط." },
    steps: [
      { en: "List candidate prices (70% to 160% of today's, in round steps).", ar: "اذكر الأسعار المرشحة (من 70% إلى 160% من السعر الحالي، بخطوات مقربة)." },
      { en: "Run every price through all 10,000 futures.", ar: "شغّل كل سعر عبر الـ 10,000 مستقبل." },
      { en: "Keep the price with the highest average profit.", ar: "احتفظ بالسعر ذي أعلى متوسط ربح." },
    ],
    formula: "best price = argmax over prices of  average profit(price, future_i)",
    example: {
      setup: { en: "Simplified to three equally likely futures (K EGP profit):", ar: "مبسّط إلى ثلاثة مستقبلات متساوية الاحتمال (الربح بالألف جنيه):" },
      lines: [
        { en: "550 EGP: 70, 62, 50 → average 60.7", ar: "550 جنيهًا: 70، 62، 50 ← المتوسط 60.7" },
        { en: "600 EGP: 78, 66, 44 → average 62.7", ar: "600 جنيه: 78، 66، 44 ← المتوسط 62.7" },
        { en: "650 EGP: 84, 65, 35 → average 61.3", ar: "650 جنيهًا: 84، 65، 35 ← المتوسط 61.3" },
      ],
      result: { en: "600 wins. 650 is best if customers barely react, but loses badly if they react strongly.", ar: "يفوز 600. سعر 650 هو الأفضل إذا كان رد فعل العملاء ضعيفًا، لكنه يخسر كثيرًا إذا كان قويًا." },
    },
    uses: [
      { who: "cfo", why: { en: "Sets the price that protects margin in most futures.", ar: "يحدد السعر الذي يحمي الهامش في أغلب المستقبلات." } },
      { who: "cmo", why: { en: "Checks the volume lost at each price.", ar: "يراجع الحجم المفقود عند كل سعر." } },
    ],
    where: { en: "Decision Room (pricing), the flow page, Question 2.", ar: "غرفة القرار (التسعير)، صفحة المسار، السؤال 2." },
    limits: { en: "Averages hide pain: the board also shows the low end so you can see the bad case.", ar: "المتوسطات تخفي الألم: لذلك يعرض المجلس الحد الأدنى أيضًا لترى الحالة السيئة." },
  },
  {
    id: "dcf",
    part: 4,
    name: { en: "Discounted cash flow and payback", ar: "التدفقات النقدية المخصومة وفترة الاسترداد" },
    plain: { en: "Is a new branch worth it once you count that money later is worth less than money now?", ar: "هل يستحق الفرع الجديد، مع احتساب أن المال لاحقًا أقل قيمة من المال الآن؟" },
    analogy: { en: "100 EGP next year is worth less than 100 EGP today, because today's 100 could be working for you.", ar: "100 جنيه العام القادم أقل قيمة من 100 جنيه اليوم، لأن مائة اليوم يمكن أن تعمل لصالحك." },
    steps: [
      { en: "Write out 36 months of cash: set-up cost, the slow start, then the monthly profit.", ar: "اكتب 36 شهرًا من النقد: تكلفة التأسيس، والبداية البطيئة، ثم الربح الشهري." },
      { en: "Discount each month at 22% a year and add them up: net present value (NPV).", ar: "اخصم كل شهر بنسبة 22% سنويًا واجمعها: صافي القيمة الحالية (NPV)." },
      { en: "Payback: the month the running total turns positive.", ar: "فترة الاسترداد: الشهر الذي يصبح فيه المجموع التراكمي موجبًا." },
    ],
    formula: "NPV = Σ cash_t ÷ (1 + r)^t,   r = 1.22^(1/12) − 1 ≈ 1.67% a month",
    example: {
      setup: { en: "New branch: 600K set-up, −20K a month for 3 months, then +40K a month.", ar: "فرع جديد: 600 ألف للتأسيس، و−20 ألفًا شهريًا لمدة 3 أشهر، ثم +40 ألفًا شهريًا." },
      lines: [
        { en: "Running total after month 3: −660K. Then +40K a month needs 16.5 months.", ar: "المجموع بعد الشهر 3: −660 ألفًا. ثم +40 ألفًا شهريًا تحتاج 16.5 شهرًا." },
        { en: "Payback in month 20.", ar: "الاسترداد في الشهر 20." },
        { en: "NPV over 36 months at 22% a year: +301K.", ar: "صافي القيمة الحالية خلال 36 شهرًا بنسبة 22% سنويًا: +301 ألف." },
      ],
      result: { en: "Worth doing on the median, but 20 months of cash are tied up: the cash floor rule decides when.", ar: "يستحق التنفيذ حسب الوسيط، لكن 20 شهرًا من النقد ستكون محبوسة: وقاعدة الحد الأدنى للنقد تحدد التوقيت." },
    },
    uses: [
      { who: "cfo", why: { en: "Owns cost of capital and the 22% rate.", ar: "يملك تكلفة رأس المال ونسبة الـ 22%." } },
      { who: "coo", why: { en: "Owns the set-up and running costs.", ar: "يملك تكاليف التأسيس والتشغيل." } },
      { who: "cmo", why: { en: "Owns how fast the branch fills with customers.", ar: "يملك سرعة امتلاء الفرع بالعملاء." } },
    ],
    where: { en: "Decision Room (new location questions), the flow page, Question 3.", ar: "غرفة القرار (أسئلة الموقع الجديد)، صفحة المسار، السؤال 3." },
    limits: { en: "Months 20 to 36 are the least certain and carry much of the value.", ar: "الأشهر من 20 إلى 36 هي الأقل يقينًا وتحمل جزءًا كبيرًا من القيمة." },
  },
  {
    id: "option",
    part: 4,
    name: { en: "Real option (pilot first)", ar: "الخيار الحقيقي (التجربة أولًا)" },
    plain: { en: "Is it worth paying for a small trial that tells you whether to go big?", ar: "هل يستحق دفع ثمن تجربة صغيرة تخبرك إن كان يجب التوسع؟" },
    analogy: { en: "Renting before buying: you pay a little to keep the right to walk away.", ar: "مثل الإيجار قبل الشراء: تدفع قليلًا لتحتفظ بحق الانسحاب." },
    steps: [
      { en: "Run a 3-month pilot.", ar: "نفّذ تجربة لمدة 3 أشهر." },
      { en: "Continue only if the pilot shows demand at least 1.1 × break-even.", ar: "استمر فقط إذا أظهرت التجربة طلبًا لا يقل عن 1.1 × نقطة التعادل." },
      { en: "Compare: open now vs pilot then decide, across the same futures.", ar: "قارن: الفتح الآن مقابل التجربة ثم القرار، عبر نفس المستقبلات." },
    ],
    formula: "value(pilot) = − pilot cost + P(good) × value(open | good)",
    example: {
      setup: { en: "Half the futures are good (+900K if you open), half are bad (−700K). A pilot costs 150K.", ar: "نصف المستقبلات جيدة (+900 ألف إذا فتحت)، ونصفها سيئ (−700 ألف). التجربة تكلف 150 ألفًا." },
      lines: [
        { en: "Open now: 0.5 × 900 + 0.5 × (−700) = +100K.", ar: "الفتح الآن: 0.5 × 900 + 0.5 × (−700) = +100 ألف." },
        { en: "Pilot first: −150 + 0.5 × 900 = +300K (in bad futures you stop after the pilot).", ar: "التجربة أولًا: −150 + 0.5 × 900 = +300 ألف (في المستقبلات السيئة تتوقف بعد التجربة)." },
      ],
      result: { en: "The pilot is worth 200K more, because it cuts off the bad half.", ar: "التجربة تساوي 200 ألف أكثر، لأنها تقطع النصف السيئ." },
    },
    uses: [
      { who: "cfo", why: { en: "Limits how much cash is at risk.", ar: "يحدّ من حجم النقد المعرّض للخطر." } },
      { who: "risk", why: { en: "Prefers reversible steps.", ar: "يفضّل الخطوات القابلة للتراجع." } },
      { who: "coo", why: { en: "Runs the pilot.", ar: "يدير التجربة." } },
    ],
    where: { en: "Decision Room (new location: \"Pilot first\" option), the flow page, Question 3.", ar: "غرفة القرار (موقع جديد: خيار «التجربة أولًا»)، صفحة المسار، السؤال 3." },
    limits: { en: "A pilot delays the good case by months and a small pilot may not look like the full thing.", ar: "التجربة تؤخر الحالة الجيدة لأشهر، والتجربة الصغيرة قد لا تشبه المشروع الكامل." },
  },
  {
    id: "thompson",
    part: 4,
    name: { en: "Thompson sampling (smart test budget)", ar: "عيّنات طومسون (ميزانية اختبار ذكية)" },
    plain: { en: "How do you split a small test budget so you learn which channel is best without wasting money?", ar: "كيف توزّع ميزانية اختبار صغيرة لتعرف أي قناة الأفضل دون إهدار المال؟" },
    analogy: { en: "Trying restaurants: you go more often to the ones that seem best, but still give the others a chance.", ar: "مثل تجربة المطاعم: تذهب أكثر للتي تبدو الأفضل، لكنك تعطي غيرها فرصة." },
    steps: [
      { en: "For each channel, count the share of the 10,000 futures in which it is the best.", ar: "لكل قناة، احسب نسبة الـ 10,000 مستقبل التي تكون فيها الأفضل." },
      { en: "A channel under 10% gets nothing.", ar: "القناة التي تقل عن 10% لا تحصل على شيء." },
      { en: "Split the test budget in proportion to the rest.", ar: "وزّع ميزانية الاختبار بالتناسب على الباقي." },
    ],
    formula: "share_c = P(c is best) ÷ Σ P(best), for channels with P ≥ 10%",
    example: {
      setup: { en: "30K test budget. Meta is best in 62% of futures, Google in 30%, TikTok in 8%.", ar: "ميزانية اختبار 30 ألفًا. ميتا الأفضل في 62% من المستقبلات، وجوجل في 30%، وتيك توك في 8%." },
      lines: [
        { en: "TikTok is under 10%: 0.", ar: "تيك توك أقل من 10%: صفر." },
        { en: "Meta: 62 ÷ 92 × 30 = 20.2K. Google: 30 ÷ 92 × 30 = 9.8K.", ar: "ميتا: 62 ÷ 92 × 30 = 20.2 ألف. جوجل: 30 ÷ 92 × 30 = 9.8 آلاف." },
      ],
      result: { en: "Next month's results update the chances, and the split moves toward the winner.", ar: "نتائج الشهر القادم تحدّث الفرص، ويتحرك التوزيع نحو الفائز." },
    },
    uses: [
      { who: "cmo", why: { en: "Runs channel tests.", ar: "يدير اختبارات القنوات." } },
      { who: "cfo", why: { en: "Keeps the test budget small.", ar: "يُبقي ميزانية الاختبار صغيرة." } },
    ],
    where: { en: "Decision Room (\"small test first\" when evidence is thin), the flow page, Question 1.", ar: "غرفة القرار («تجربة صغيرة أولًا» عندما يكون الدليل ضعيفًا)، صفحة المسار، السؤال 1." },
    limits: { en: "Needs results to come back. A channel whose effect shows only after months learns slowly.", ar: "يحتاج أن تعود النتائج. القناة التي يظهر أثرها بعد أشهر تتعلم ببطء." },
  },
  {
    id: "portfolio",
    part: 4,
    name: { en: "Portfolio optimiser (the quarterly plan)", ar: "محسّن المحفظة (الخطة الربعية)" },
    plain: { en: "Which initiatives should start in which quarter, given limited money and people?", ar: "أي مبادرات يجب أن تبدأ في أي ربع، مع محدودية المال والناس؟" },
    analogy: { en: "Planning a year of home renovations: the kitchen before the floors, not everything in the same month, and within the budget.", ar: "مثل تخطيط سنة من تجديدات المنزل: المطبخ قبل الأرضيات، لا كل شيء في نفس الشهر، وضمن الميزانية." },
    steps: [
      { en: "Each initiative has a cost, a gain range, a lead time and maybe prerequisites or alternatives.", ar: "لكل مبادرة تكلفة، ونطاق مكسب، ومدة تجهيز، وربما متطلبات مسبقة أو بدائل." },
      { en: "A second optimiser makes yes/no start decisions per quarter under a spend cap, the cash floor and a limit on starts at once.", ar: "محسّن ثانٍ يتخذ قرارات بدء نعم/لا لكل ربع، تحت سقف إنفاق، والحد الأدنى للنقد، وحد لعدد البدايات المتزامنة." },
      { en: "The chosen set is then simulated together, so the plan's low end is the low end of the whole plan.", ar: "ثم تُحاكى المجموعة المختارة معًا، فيكون الحد الأدنى للخطة هو الحد الأدنى للخطة كلها." },
    ],
    formula: "goal low end = P10(Σ gains + interactions)   ≠   Σ P10(gains)",
    example: {
      setup: { en: "Four initiatives, 150K to spend per quarter: new rep (80K), Google test (30K), price rise (0), second branch (600K, needs 2 quarters of positive cash).", ar: "أربع مبادرات، و150 ألفًا للإنفاق كل ربع: موظف مبيعات (80 ألفًا)، اختبار جوجل (30 ألفًا)، رفع السعر (صفر)، فرع ثانٍ (600 ألف، يحتاج ربعين من النقد الموجب)." },
      lines: [
        { en: "Q1: price rise + Google test + new rep = 110K, under the cap.", ar: "الربع 1: رفع السعر + اختبار جوجل + موظف جديد = 110 آلاف، تحت السقف." },
        { en: "The branch doesn't fit any quarter this year without breaking the cash floor, so it waits.", ar: "الفرع لا يناسب أي ربع هذا العام دون كسر الحد الأدنى للنقد، فيؤجل." },
      ],
      result: { en: "The plan shows Q1 starts, a goal with a likely range, and why the branch was left out.", ar: "تعرض الخطة بدايات الربع 1، وهدفًا بنطاق مرجّح، وسبب استبعاد الفرع." },
    },
    uses: [
      { who: "chair", why: { en: "Turns approved decisions into one plan.", ar: "يحوّل القرارات المعتمدة إلى خطة واحدة." } },
      { who: "cfo", why: { en: "Sets the spend cap.", ar: "يحدد سقف الإنفاق." } },
      { who: "coo", why: { en: "Limits how many things start at once.", ar: "يحدّ من عدد الأشياء التي تبدأ في نفس الوقت." } },
    ],
    where: { en: "Plan (\"Audit: how the initiatives were chosen\").", ar: "الخطة («تدقيق: كيف اختيرت المبادرات»)." },
    limits: { en: "Only initiatives on the list compete. A good idea nobody added isn't considered.", ar: "تتنافس فقط المبادرات الموجودة في القائمة. فكرة جيدة لم يضفها أحد لا تُحتسب." },
  },
  {
    id: "goal",
    part: 4,
    name: { en: "Goal-seek over seven levers", ar: "البحث عن الهدف عبر سبع أدوات" },
    plain: { en: "How do we grow sales 20%, or profit 10%, and what does it do to profit and cash?", ar: "كيف نزيد المبيعات 20% أو الربح 10%، وماذا يفعل ذلك بالربح والنقد؟" },
    analogy: { en: "Like packing for a trip with a weight limit: at each step you add the item worth the most per kilo, and you stop when you have what you need.", ar: "مثل تجهيز حقيبة سفر بحد للوزن: في كل خطوة تضيف الغرض الأعلى قيمة لكل كيلو، وتتوقف عندما يكتمل ما تحتاجه." },
    steps: [
      { en: "Seven levers: ads per channel, sales hires, price (−5% to +10%), a customer-retention programme, new distribution points or partners, supplier costs and overhead. Hard limits first: the headcount limit and the cash floor.", ar: "سبع أدوات: الإعلان لكل قناة، وتعيين مندوبي مبيعات، والسعر (من −5% إلى +10%)، وبرنامج للاحتفاظ بالعملاء، ومنافذ أو شركاء توزيع جدد، وتكلفة الموردين، والمصاريف الثابتة. الحدود الصارمة أولًا: الحد الأقصى للموظفين والحد الأدنى للنقد." },
      { en: "At each step, try every lever one notch further. For a sales goal keep the move with the most extra sales per pound of profit given up; moves that raise sales and profit together go first. For a profit goal keep the move with the most extra profit. Stop at the goal.", ar: "في كل خطوة، جرّب كل أداة درجة إضافية. لهدف المبيعات احتفظ بالحركة التي تضيف أكبر مبيعات لكل جنيه ربح يُتنازل عنه؛ والحركات التي ترفع المبيعات والربح معًا تأتي أولًا. لهدف الربح احتفظ بالحركة التي تضيف أكبر ربح. وتوقف عند الهدف." },
      { en: "Run the plan through 2,000 futures. It only counts as \"keeps profit and cash\" if it does so in 9 of 10 futures. Otherwise a safe plan is also given: the most growth that keeps both, dropping the least certain levers first.", ar: "شغّل الخطة عبر 2,000 مستقبل محتمل. لا تُعدّ «تحافظ على الربح والنقد» إلا إذا فعلت ذلك في 9 من كل 10. وإلا تُعطى أيضًا خطة آمنة: أكبر نمو يحافظ على الاثنين، مع إسقاط الأدوات الأقل يقينًا أولًا." },
      { en: "Levers with no history start from stated assumptions: retention keeps up to 4% of revenue, each partner adds about 3% after 6 months, about 2% off supplier costs is achievable, each 1% overhead cut loses about 0.25% of revenue.", ar: "الأدوات التي ليس لها تاريخ تبدأ من افتراضات معلنة: الاحتفاظ بالعملاء يحفظ حتى 4% من الإيراد، وكل شريك يضيف حوالي 3% بعد 6 أشهر، ويمكن توفير حوالي 2% من تكلفة الموردين، وكل تخفيض 1% في المصاريف الثابتة يُفقد حوالي 0.25% من الإيراد." },
    ],
    formula: "price: Δsales = R·[(1+d)^(1+e) − 1]     score = Δsales ÷ (profit given up)     keeps profit if P10(Δprofit) ≥ 0",
    example: {
      setup: { en: "Sales of 1.2M a year; the goal is +20%, so +240K. Three moves are on the table:", ar: "مبيعات 1.2 مليون سنويًا؛ والهدف +20%، أي +240 ألفًا. أمامنا ثلاث حركات:" },
      lines: [
        { en: "A retention programme: +60K sales, +5K profit. It raises both, so it goes first.", ar: "برنامج احتفاظ بالعملاء: +60 ألف مبيعات، +5 آلاف ربح. يرفع الاثنين، فيأتي أولًا." },
        { en: "More Meta ads: +100K sales for 20K of profit given up, so 5 of sales per pound. A new partner: +50K for 25K, so 2 per pound. Meta goes next.", ar: "إعلانات ميتا أكثر: +100 ألف مبيعات مقابل التنازل عن 20 ألف ربح، أي 5 مبيعات لكل جنيه. شريك جديد: +50 ألفًا مقابل 25 ألفًا، أي 2 لكل جنيه. ميتا تأتي بعده." },
        { en: "After both, sales are +160K: still short, so the partner is added too: +210K. The search keeps going until +240K or until no move adds sales.", ar: "بعد الاثنين، المبيعات +160 ألفًا: ما زالت أقل، فيُضاف الشريك أيضًا: +210 آلاف. ويستمر البحث حتى +240 ألفًا أو حتى لا تضيف أي حركة مبيعات." },
        { en: "In 2,000 futures, profit stays above zero in only 85% of them: less than 9 in 10, so the answer is \"reachable at a cost\", with a safe plan without the partner.", ar: "في 2,000 مستقبل محتمل، يبقى الربح فوق الصفر في 85% منها فقط: أقل من 9 من 10، فتكون الإجابة «ممكن ولكن بتكلفة»، مع خطة آمنة بدون الشريك." },
      ],
      result: { en: "The owner sees the plan, its sales and profit ranges, what it does to cash, the safe plan, and the assumptions to check first.", ar: "يرى المالك الخطة، ونطاقي المبيعات والربح، وأثرها على النقد، والخطة الآمنة، والافتراضات التي يجب التحقق منها أولًا." },
    },
    uses: [
      { who: "chair", why: { en: "Answers goal questions (\"grow sales 20%\", \"raise profit 10%\") with one plan.", ar: "يجيب أسئلة الأهداف («زد المبيعات 20%»، «زد الربح 10%») بخطة واحدة." } },
      { who: "cfo", why: { en: "Checks that the plan keeps profit and the cash floor in 9 of 10 futures.", ar: "يتحقق أن الخطة تحافظ على الربح والحد الأدنى للنقد في 9 من 10." } },
      { who: "cmo", why: { en: "Weighs ads against price, retention and partners, not only against each other.", ar: "يوازن الإعلانات مقابل السعر والاحتفاظ والشركاء، لا مقابل بعضها فقط." } },
      { who: "coo", why: { en: "Brings in supplier costs and overhead for profit goals.", ar: "يضيف تكلفة الموردين والمصاريف الثابتة لأهداف الربح." } },
    ],
    where: { en: "The model test and the worked example on the flow page (question 4). Not yet a page in the app.", ar: "اختبار النماذج والمثال المشروح في صفحة المسار (السؤال 4). ليس صفحة في التطبيق بعد." },
    limits: { en: "Retention, partner, supplier and overhead effects are assumptions until the company tries them; where the real effect is half, the plan over-promises (the 9-in-10 rule catches most of it). The search takes one best step at a time, so it can miss a combination that only pays off together.", ar: "آثار الاحتفاظ والشركاء والموردين والمصاريف افتراضات حتى تجربها الشركة؛ وحيث يكون الأثر الحقيقي النصف، تَعِد الخطة بأكثر مما تحقق (وقاعدة 9 من 10 تلتقط معظم ذلك). والبحث يأخذ أفضل خطوة واحدة في كل مرة، فقد يفوّت مزيجًا لا يربح إلا مجتمعًا." },
  },

  /* ---------------------------------------------------------------- part 5 */
  {
    id: "attribution",
    part: 5,
    name: { en: "Scoring a decision (before and after)", ar: "تقييم القرار (قبل وبعد)" },
    plain: { en: "Once a decision has been live for two monthly closes, how much did it actually add?", ar: "بعد أن يعمل القرار لإغلاقين شهريين، كم أضاف فعلًا؟" },
    analogy: { en: "Weighing yourself for three weeks before a diet and again after it started: the change in the average is the first estimate of what the diet did.", ar: "مثل أن تزن نفسك ثلاثة أسابيع قبل الحمية ثم بعد بدئها: تغيّر المتوسط هو أول تقدير لأثر الحمية." },
    steps: [
      { en: "Average operating profit over the 3 months before the decision, and over the closed months since it went live.", ar: "متوسط ربح التشغيل في الأشهر الثلاثة قبل القرار، وفي الأشهر المغلقة منذ تنفيذه." },
      { en: "The monthly difference × 12 is the suggested yearly result. If several decisions went live at the same time, it is split equally between them.", ar: "الفرق الشهري × 12 هو النتيجة السنوية المقترحة. وإذا بدأت عدة قرارات في نفس الوقت، يُقسَّم بينها بالتساوي." },
      { en: "You confirm or correct the score; the ledger then compares it with the prediction. For some initiatives the plan records a better way to measure (a geo-holdout test you run), but the app doesn't compute that comparison for you yet.", ar: "تؤكد الرقم أو تصححه؛ ثم يقارنه السجل بالتوقع. لبعض المبادرات تسجّل الخطة طريقة قياس أدق (اختبار مناطق مقارنة تنفذه أنت)، لكن التطبيق لا يحسب هذه المقارنة نيابة عنك بعد." },
    ],
    formula: "suggested result = (avg profit after − avg profit 3 months before) × 12 ÷ decisions live at the same time",
    example: {
      setup: { en: "A Google budget increase went live in March. Nothing else changed at the same time.", ar: "زيادة في ميزانية جوجل بدأت في مارس. ولم يتغير شيء آخر في نفس الوقت." },
      lines: [
        { en: "Dec–Feb operating profit: 100K a month on average. April–May: 130K.", ar: "ربح التشغيل من ديسمبر إلى فبراير: 100 ألف شهريًا في المتوسط. أبريل ومايو: 130 ألفًا." },
        { en: "Difference 30K a month × 12 = 360K a year.", ar: "الفرق 30 ألفًا شهريًا × 12 = 360 ألفًا سنويًا." },
        { en: "If a price change had also gone live in March, each decision would get 180K.", ar: "لو بدأ تغيير سعر أيضًا في مارس، لأخذ كل قرار 180 ألفًا." },
      ],
      result: { en: "The ledger suggests 360K; you confirm it, and it is scored against the decision's predicted range.", ar: "يقترح السجل 360 ألفًا؛ تؤكده، فيُقيَّم مقابل النطاق المتوقع للقرار." },
    },
    uses: [
      { who: "chair", why: { en: "Reports which past decisions worked.", ar: "يعرض أي القرارات السابقة نجحت." } },
      { who: "cfo", why: { en: "Checks the suggested score against the books before confirming it.", ar: "يراجع الرقم المقترح مقابل الدفاتر قبل تأكيده." } },
    ],
    where: { en: "Decision Ledger, monthly close.", ar: "سجل القرارات، الإغلاق الشهري." },
    limits: { en: "Before-and-after can't separate the decision from the season or the market: a Ramadan peak or a market-wide rise gets credited to the decision. That's why the score is a suggestion you confirm, not a verdict.", ar: "المقارنة قبل وبعد لا تفصل القرار عن الموسم أو السوق: ذروة رمضان أو صعود عام في السوق تُنسب للقرار. لذلك الرقم اقتراح تؤكده، لا حكمًا نهائيًا." },
  },
  {
    id: "calibration",
    part: 5,
    name: { en: "Learning from results (calibration with shrinkage)", ar: "التعلم من النتائج (المعايرة مع التقليص)" },
    plain: { en: "When predictions keep missing in one direction, how does the model correct itself without overreacting?", ar: "عندما تخطئ التوقعات باستمرار في اتجاه واحد، كيف يصحح النموذج نفسه دون مبالغة؟" },
    analogy: { en: "A scale that reads 1 kg heavy: you adjust it, but not on one weighing; after a few, you trust the correction.", ar: "ميزان يقرأ كيلو زيادة: تعدّله، لكن ليس من وزنة واحدة؛ بعد عدة وزنات تثق بالتعديل." },
    steps: [
      { en: "For each scored decision: actual ÷ predicted.", ar: "لكل قرار مُقيَّم: الفعلي ÷ المتوقع." },
      { en: "Average them (on the log scale) together with 3 imaginary decisions that hit exactly (N0 = 3), so a few results move it only part of the way.", ar: "احسب متوسطها (على المقياس اللوغاريتمي) مع 3 قرارات تخيلية أصابت تمامًا (N0 = 3)، فلا تحرّكه نتائج قليلة إلا جزءًا من الطريق." },
      { en: "The ranges too: a likely range should contain 80% of results. Too many misses → wider ranges.", ar: "والنطاقات أيضًا: يجب أن يحتوي النطاق المرجّح على 80% من النتائج. كثرة الأخطاء ← نطاقات أوسع." },
    ],
    formula: "multiplier = exp( Σ ln(actual ÷ predicted) ÷ (N0 + n) ),   N0 = 3",
    example: {
      setup: { en: "Two ad decisions came in at 70% and 80% of their prediction.", ar: "قراران إعلانيان جاءا بنسبة 70% و80% من توقعهما." },
      lines: [
        { en: "ln 0.7 + ln 0.8 = −0.58. Divided by 3 + 2 = 5 → −0.116.", ar: "مجموع اللوغاريتمات (ln 0.7 و ln 0.8) يساوي −0.58، ونقسمه على 3 + 2 = 5 فيكون −0.116." },
        { en: "Multiplier = e^−0.116 = 0.89: ad responses are scaled down 11%.", ar: "المضاعِف = e^−0.116 = 0.89: تُخفَّض استجابات الإعلان 11%." },
        { en: "With only the 70% result, the change would be 0.91: about a quarter of the way.", ar: "مع نتيجة الـ 70% وحدها، يكون التغيير 0.91: حوالي ربع المسافة." },
      ],
      result: { en: "Next ad advice is more modest, without one bad month rewriting the model.", ar: "النصيحة الإعلانية القادمة أكثر تواضعًا، دون أن يعيد شهر سيئ واحد كتابة النموذج." },
    },
    uses: [
      { who: "quant", why: { en: "Applies the corrections to the next session.", ar: "يطبّق التصحيحات على الجلسة القادمة." } },
      { who: "cmo", why: { en: "Ad curves learn from real campaigns.", ar: "منحنيات الإعلان تتعلم من حملات حقيقية." } },
      { who: "cso", why: { en: "Rep productivity learns from real hires.", ar: "إنتاجية الموظفين تتعلم من تعيينات حقيقية." } },
    ],
    where: { en: "Decision Ledger (scored decisions), and quietly inside every later session.", ar: "سجل القرارات (القرارات المُقيَّمة)، وبهدوء داخل كل جلسة لاحقة." },
    limits: { en: "It needs scored decisions. In the first months the model runs on priors.", ar: "يحتاج قرارات مُقيَّمة. في الأشهر الأولى يعمل النموذج بالمعرفة المسبقة." },
  },
  {
    id: "grounded",
    part: 5,
    name: { en: "Groundedness check", ar: "فحص الاستناد للأرقام" },
    plain: { en: "How do you stop the AI from inventing a number?", ar: "كيف تمنع الذكاء الاصطناعي من اختراع رقم؟" },
    analogy: { en: "An editor who checks every figure in an article against the source table and cuts any sentence that doesn't match.", ar: "مثل محرر يطابق كل رقم في المقال مع جدول المصدر ويحذف أي جملة لا تتطابق." },
    steps: [
      { en: "The advisors write words; they are told to copy numbers only from the computed table.", ar: "المستشارون يكتبون الكلمات؛ ومطلوب منهم نسخ الأرقام من الجدول المحسوب فقط." },
      { en: "Ordinary code (not AI) finds every number in the text and looks for it in the computed facts, within display rounding, same sign.", ar: "شيفرة عادية (ليست ذكاءً اصطناعيًا) تجد كل رقم في النص وتبحث عنه في الحقائق المحسوبة، ضمن تقريب العرض، وبنفس الإشارة." },
      { en: "A sentence with a number that isn't found is deleted before you see it.", ar: "الجملة التي تحتوي رقمًا غير موجود تُحذف قبل أن تراها." },
    ],
    example: {
      setup: { en: "The computed best estimate is +50K. The Chair writes two sentences:", ar: "أفضل تقدير محسوب هو +50 ألفًا. يكتب الرئيس جملتين:" },
      lines: [
        { en: "\"This adds about EGP 50K a year.\" → 50K is in the table: kept.", ar: "«هذا يضيف حوالي 50 ألف جنيه سنويًا.» ← 50 ألفًا موجودة في الجدول: تبقى." },
        { en: "\"Profit could rise by EGP 52K.\" → 52K isn't anywhere: deleted.", ar: "«قد يرتفع الربح 52 ألف جنيه.» ← 52 ألفًا غير موجودة: تُحذف." },
      ],
      result: { en: "Every number you read was computed by the math, not written by the AI.", ar: "كل رقم تقرؤه حسبته الرياضيات، لا كتبه الذكاء الاصطناعي." },
    },
    uses: [
      { who: "chair", why: { en: "Every explanation the Chair writes passes through it.", ar: "كل شرح يكتبه يمر عبره." } },
      { who: "challenger", why: { en: "Even objections must cite real numbers.", ar: "حتى الاعتراضات يجب أن تستشهد بأرقام حقيقية." } },
    ],
    where: { en: "Every AI answer: Decision Room, Ask an advisor, recommendations, report.", ar: "كل إجابة من الذكاء الاصطناعي: غرفة القرار، اسأل مستشارًا، التوصيات، التقرير." },
    limits: { en: "It checks numbers, not reasoning. A correct number used in a weak argument still passes; that's what the Challenger is for.", ar: "يفحص الأرقام لا المنطق. رقم صحيح في حجة ضعيفة يمر؛ ولهذا يوجد المعارِض." },
  },
];
