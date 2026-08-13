# مِرصد

نظام عربي كامل الاتجاه من اليمين إلى اليسار لمتابعة أهداف الأقسام، والمهام الأسبوعية، والتقارير، ومؤشرات الأداء. يدعم المشروع مصدرَي بيانات حقيقيين من خلال عقد موحّد:

- `mock`: نموذج تجريبي يعمل محليًا ويحفظ التعديلات في `localStorage`.
- `supabase`: تسجيل دخول وجلسات وقراءة وكتابة فعلية عبر Supabase، مع تطبيق الصلاحيات بواسطة RLS ومسار خادمي آمن لدعوة المستخدمين.

> مسار البيئات والنشر الآمن موثق في [docs/ENVIRONMENTS.md](docs/ENVIRONMENTS.md). أوامر قاعدة البيانات العامة معطلة؛ استخدم أوامر Staging المحمية فقط بعد إنشاء مشروع `mirsad-staging` مستقل.

## المتطلبات

- Node.js `22.13` أو أحدث.
- npm.
- لا يلزم حساب Supabase لتشغيل الوضع التجريبي.

## التشغيل المحلي بوضع Demo

```bash
npm install
cp .env.example .env.local
npm run dev
```

افتح [http://localhost:3000](http://localhost:3000). هذا المنفذ مخصص للتطوير المحلي ببيانات Mock؛ إذا كان مستخدمًا يتوقف الأمر برسالة واضحة ولا ينتقل تلقائيًا إلى منفذ آخر.

القيمة الافتراضية في `.env.local`:

```dotenv
NEXT_PUBLIC_DATA_MODE=mock
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

لا يحتاج هذا الوضع إلى مفاتيح خارجية. تُحفظ التعديلات في المتصفح ويمكن لمدير النظام استعادة البيانات الأصلية من صفحة إعداد النظام.

### الحسابات التجريبية

| الدور | البريد | كلمة المرور |
|---|---|---|
| مدير المنصة | `platform@mirsad.local` | `Platform123!` |
| مسؤول المستخدمين | `admin@mirsad.local` | `Admin123!` |
| الموارد البشرية | `hr@mirsad.local` | `HrDemo123!` |
| الإدارة العامة | `management@mirsad.local` | `Manage123!` |
| مشرف التسويق | `marketing@mirsad.local` | `Dept123!` |
| موظفة التسويق | `noura.marketing@mirsad.local` | `Employee123!` |

تظهر بطاقات تعبئة هذه الحسابات في صفحة الدخول عند تشغيل `mock` فقط، ولا تظهر في وضع Supabase.

## أوامر التحقق

```bash
npm run lint
npm run typecheck
npm run build
npm test
```

يشغّل `npm test` البناء ثم اختبار الصفحة المولّدة. يكفي عادةً `npm run lint && npm run typecheck && npm run build` قبل الدمج أو النشر.

## البنية المهمة

```text
app/                          صفحات App Router ومسارات API
app/api/admin/invite/         دعوة المستخدمين من الخادم فقط
app/auth/callback/            إكمال الدعوة وتعيين كلمة المرور
src/components/               مكونات الواجهة القابلة لإعادة الاستخدام
src/features/                 الأهداف والمهام والتقارير والإدارة والمصادقة
src/data/providers/           عقد البيانات ومزودا Mock وSupabase
src/data/mock/                البيانات العربية التجريبية
src/data/supabase/            المصادقة والعميل والمحوّلات ومزود CRUD
src/lib/                      الصلاحيات والحسابات ودوال التاريخ
src/types/                    أنواع TypeScript المشتركة
supabase/migrations/          الترحيلات مرتبة زمنيًا
supabase/verify_runtime_alignment.sql  فحص قراءة فقط بعد الترحيل
```

## كيف تعمل طبقة البيانات

لا تعتمد الواجهات مباشرةً على `localStorage` أو على جداول Supabase؛ بل تستخدم عقد Data Provider واحدًا.

- في `mock` تُحمّل بيانات البداية وتُحفظ التغييرات محليًا.
- في `supabase` يستعيد النظام جلسة Supabase Auth، ويتحقق من أن الملف الشخصي فعال، ثم يحمّل البيانات المسموحة للمستخدم عبر RLS. عمليات إنشاء الأهداف والمهام والمستخدمين والأقسام وتعديلها وأرشفتها تعمل على قاعدة البيانات الفعلية.
- يستطيع مدير المنصة إنشاء جميع الأدوار وإدارة الإعدادات الحساسة. يدير مسؤول النظام الحسابات التشغيلية والأقسام والهيكل وحد الأهداف فقط، ولا يرى مساحة العمل أو بقية إعدادات المنصة. يبقى القسم الأساسي في `profiles.department_id`، وتحفظ جميع العضويات في `profile_departments`.
- يملك الموظف لوحة مستقلة وصفحة «مهامي» وتقويمًا يقتصر على مهامه المسندة، ولا يستطيع سوى بدء المهمة أو تعليقها أو إكمالها. تفرض قاعدة البيانات هذا القيد عبر RLS ودالة RPC محدودة.
- يظهر لمشرف القسم أيضًا مسار «مهامي» للمهام المسندة إليه شخصيًا، بما فيها مهام من قسم آخر. يملك في القسم الآخر صلاحيات التنفيذ فقط، وتبقى صلاحيات التعديل والإسناد والأرشفة والحذف لمشرف القسم المالك ومدير النظام.
- عند إنشاء مهمة يختار المشرف التنفيذ بنفسه، أو الإسناد لموظف في فريقه، أو الإسناد لمشرف قسم آخر. المشرف المستلم يستطيع تنفيذ المهمة الرئيسية مباشرة أو تقسيمها إلى مهام تفصيلية لفريقه. تقدم المهمة الرئيسية يشتق تلقائيًا من التفاصيل الفعالة، ولا ترتبط التفاصيل بالهدف حتى لا تتضاعف مؤشرات الإنجاز.
- يحدد مدير النظام لكل قسم هل يعمل بمشرف واحد أو يسمح بعدة مشرفين. إذا وجد مشرف فعال واحد يختاره النظام تلقائيًا، ولا يظهر حقل اسم المشرف. وعند وجود عدة مشرفين في قسم مفعّل للنمط المتعدد يظهر الاختيار بينهم فقط.
- تحتسب المهمة المشتركة مرة واحدة في إجمالي الشركة، وتظهر في الوقت نفسه كمساهمة للقسم الطالب والقسم المنفذ. تعرض لوحات الإدارة والأقسام والتقارير المهام الداخلية والمشتركة والواردة والصادرة، كما تفصل تقارير المشرفين التنفيذ الذاتي والتفويض الناجح والمهام المستلمة.
- يستطيع مدير النظام تشغيل مؤقت المهام عامًّا ثم تفعيله لموظفين أو مشرفين محددين من إدارة المستخدمين، ويختار مشرف المهمة تفعيل المؤقت لكل مهمة على حدة. زر «بدء المهمة» يشغل المؤقت، و«تعليق المهمة» يوقف وقت العمل ويسجل مدة التوقف، و«استئناف المهمة» يعيد تشغيله، بينما يحفظ الإكمال وقت العمل وعدد الوقفات ومدتها والمدة الكلية من أول بدء.
- يستطيع الموظف إغلاق مهمة بحالة «لم تُنجز» مع سبب إلزامي. يُحفظ السبب كسجل تاريخي، ويتوقف المؤقت تلقائيًا، وتظهر الحالة وأسبابها في لوحة القسم ولوحة الإدارة وصفحة تفاصيل المهمة. كما تعرض صفحة المهمة للمشرف وقت العمل والوقفات لكل موظف.
- تحفظ صفحة المهمة خطًا زمنيًا غير قابل للتعديل يوضح وقت الإسناد، وأول فتح للموظف، والبدء والتعليق والاستئناف والإكمال أو عدم الإنجاز وإعادة الفتح. أول فتح يُسجل مرة واحدة لكل موظف مسند؛ الإدارة والمشرف يرون السجل الكامل، بينما يرى الموظف الأحداث المرتبطة به وبمهمته فقط.
- تعرض لوحة القسم ولوحة الإدارة العامة قسم «التنفيذ الآن»: يثبت «يعمل الآن» فقط عند وجود مؤقت فعلي مفتوح، ويعرض وقت العمل الصافي والوقفات ومدتها. أما المهمة الجارية دون مؤقت فتظهر بمدة تقديرية منذ تسجيل البدء مع توضيح أنها ليست وقت عمل صافيًا. تعرض الإدارة اسم القسم وتحترم الفلاتر الحالية، وتتحدث البيانات في وضع Supabase بالخلفية دون إعادة تحميل الصفحة.
- بطاقات مؤشرات الأهداف والمهام في لوحتي الإدارة والقسم قابلة للضغط؛ تنقل إلى القائمة المعنية وتحمل معها فلاتر السنة والربع والشهر والأسبوع والقسم والمسؤول والحالة والأولوية. وتعرض صفحات القوائم الفلاتر الموروثة بوضوح، بما فيها نطاق التاريخ والإنجاز في الموعد.
- عند تفعيل اعتماد الأهداف، يحفظ المشرف الهدف كمسودة أو يرسله للاعتماد، ولا يدخل الهدف في المؤشرات أو التقويم أو التقارير ولا يقبل مهام مرتبطة قبل الموافقة. يحدد مدير المنصة جهة الاعتماد: الإدارة العامة، أشخاص محددون، أو الاثنان معًا. لا يتدخل مدير المنصة في محتوى العمل إلا أثناء جلسة دعم مؤقتة ومسجلة. تحفظ قرارات الاعتماد والإرجاع والرفض وسحب الطلب في سجل غير قابل للتعديل، وتصل إشعارات داخل التطبيق إلى جهة الاعتماد ثم إلى منشئ الهدف والمسؤول عنه عند اتخاذ القرار.
- يستطيع الموظف إضافة مهمة إلى أحد أقسام عضويته، فتصل إلى مشرف القسم بانتظار الاعتماد. يستطيع المشرف تعديل بيانات التنفيذ، إبقاء المهمة مستقلة أو ربطها بهدف معتمد، تحديد المنفذين والمؤقت، ثم اعتمادها أو إعادتها للتعديل أو رفضها. لا تدخل المهمة في التنفيذ أو المؤشرات قبل الاعتماد، وتصل نتيجة القرار إلى الموظف داخل الإشعارات.
- حالات المهام والأهداف والمؤشرات تُعاد مواءمتها بعد الكتابة، وتبقى قيود القسم والدور مطبقة في الواجهة وقاعدة البيانات معًا.
- الحساب المعطّل لا يستطيع الاستفادة من جلسة قديمة؛ يتم رفض ملفه وتسجيل خروجه محليًا.

## تشغيل Supabase لأول مرة

> ملفات SQL مخصصة لمشروع Supabase لأنها تعتمد على `auth.users` و`auth.uid()`، وليست مخطط PostgreSQL مستقلًا عن Supabase Auth.

### 1. ربط Supabase وتطبيق الترحيلات

أوامر قاعدة البيانات العامة محظورة عمدًا في هذا الفرع. لا يستخدم المشروع الربط الضمني `supabase link` عند تشغيل أوامر Staging، بل يطلب رابط قاعدة بيانات صريحًا ويتحقق أولًا أن اسم المشروع الفعلي هو `mirsad-staging`.

بعد إنشاء مشروع Supabase مستقل للـStaging وملء ملف `.env.staging.local`، استخدم فقط:

```bash
npm run db:staging:status  # يتحقق من الهدف ثم يعرض حالة الترحيلات
npm run db:staging:check   # يتحقق من الهدف ثم يعاين الترحيلات

# يتطلب تأكيدًا صريحًا قبل تطبيق أي ترحيل:
export ALLOW_STAGING_MIGRATIONS=YES_I_CONFIRM_STAGING
npm run db:staging:push

# بيانات تجريبية وهمية فقط بعد اكتمال الترحيلات:
npm run db:staging:seed
```

بعد تطبيق جميع migrations، يستطيع مدير النظام في Staging استخدام زري **إعادة ضبط وتعبئة بيانات Demo** و**مسح نشاط Demo** من صفحة **إعداد وتشغيل النظام**. لا يحذف أي منهما المستخدمين أو الأقسام أو كلمات المرور أو إعدادات النظام، وكلاهما محجوب عن Production على مستوى الواجهة والخادم وقاعدة البيانات.

أما `npm run db:status` و`npm run db:check` و`npm run db:push` فهي محظورة، ولا تُشغّل أي أمر بعيد. راجع [دليل البيئات](docs/ENVIRONMENTS.md) قبل أي عملية قاعدة بيانات.

#### SQL Editor كخيار احتياطي لمشروع جديد

في مشروع جديد، شغّل الملفات التالية بالترتيب من Supabase SQL Editor:

1. `supabase/migrations/202607130001_init.sql`
2. `supabase/migrations/202607130002_runtime_alignment.sql`
3. `supabase/migrations/202607140001_month_week_semantics.sql`
4. `supabase/migrations/202607190001_month_weeks_from_day_one.sql`
5. `supabase/migrations/202607190002_public_branding.sql`
6. `supabase/migrations/202607190003_supervisor_soft_delete.sql`
7. `supabase/migrations/202607200001_employee_department_foundation.sql`
8. `supabase/migrations/202607200002_task_assignee_scope.sql`
9. `supabase/migrations/202607200003_employee_workspace.sql`
10. `supabase/migrations/202607200004_task_insert_returning_fix.sql`
11. `supabase/migrations/202607210001_task_timer.sql`
12. `supabase/migrations/202607220001_task_timer_workflow.sql`
13. `supabase/migrations/202607220002_task_non_completion.sql`
14. `supabase/migrations/202607220003_protect_not_completed_reopen.sql`
15. `supabase/migrations/202607310001_task_activity_timeline.sql`
16. `supabase/migrations/202608010001_supervisor_task_execution.sql`
17. `supabase/migrations/202608010002_task_delegation_and_shared_credit.sql`
18. `supabase/migrations/202608010003_department_supervision_mode.sql`
19. `supabase/migrations/202608040001_task_insert_returning_rls_fix.sql`
20. `supabase/migrations/202608060001_staging_demo_data_controls.sql`
21. `supabase/migrations/202608060002_staging_demo_data_delete_guards.sql`
22. `supabase/migrations/202608080001_goal_approval_workflow.sql`
23. `supabase/migrations/202608080002_goal_approval_notifications.sql`
24. `supabase/migrations/202608080003_employee_task_approval_workflow.sql`
25. `supabase/migrations/202608080004_cross_department_task_routing.sql`
26. `supabase/migrations/202608080005_supervisor_goal_department_scope.sql`
27. `supabase/migrations/202608110001_platform_access_roles.sql`

### دورة المهام المشتركة بين الأقسام

- عندما يختار مشرف القسم «طلب مشاركة قسم آخر»، تُحفظ المهمة بانتظار توجيه الإدارة ولا تدخل التنفيذ أو المؤشرات.
- تراجع الإدارة العامة الطلب من صفحة **توجيه المهام**، ويمكن لمدير المنصة التدخل أثناء جلسة دعم مسجلة فقط.
- يمكن للإدارة توجيهها إلى القسم المطلوب وتحديد مشرفه، أو إعادتها إلى القسم المنشئ مع سبب إلزامي.
- عند الإعادة، يحدد المشرف المنفذ داخل قسمه ثم يفعّل المهمة للتنفيذ.
- القسم المطلوب لا يرى المهمة قبل قرار الإدارة، بينما يبقى القسم المنشئ قادرًا على متابعة حالة الطلب.
- إشعارات الانتظار والإعادة والاعتماد ملوّنة بحسب نوع الإجراء.

الترحيل الأول ينشئ الجداول والأنواع والدوال والفهارس وسياسات RLS والأقسام السبعة والإعدادات الأساسية. الترحيل الثاني يطابق المخطط مع الواجهة الفعلية. الترحيلات اللاحقة تطور سير المهام والاعتمادات والصلاحيات، ويحوّل الترحيل `202608130001_annual_saturday_weeks.sql` ترقيم الأسبوع إلى رقم سنوي مع أسبوع تشغيلي يبدأ السبت وينتهي الجمعة، ويحفظ نسخة احتياطية من فترات الأهداف الأسبوعية قبل تحويلها.

على macOS يمكن نسخ كل ملف إلى الحافظة ثم لصقه في Query جديد:

```bash
pbcopy < "supabase/migrations/202607130001_init.sql"
```

شغّل كل استعلام وانتظر `Success. No rows returned`، ثم كرر مع بقية الملفات بالترتيب:

```bash
pbcopy < "supabase/migrations/202607130002_runtime_alignment.sql"
pbcopy < "supabase/migrations/202607140001_month_week_semantics.sql"
pbcopy < "supabase/migrations/202607190001_month_weeks_from_day_one.sql"
pbcopy < "supabase/migrations/202607190002_public_branding.sql"
pbcopy < "supabase/migrations/202607190003_supervisor_soft_delete.sql"
pbcopy < "supabase/migrations/202607200001_employee_department_foundation.sql"
```

لا تُعد تشغيل ترحيل مطبق مسبقًا؛ ابدأ بأول ملف لم يسبق تشغيله.

### 2. إنشاء أول مدير نظام

لا يوجد تسجيل ذاتي. أنشئ الحساب الأول من Supabase Dashboard عبر `Authentication > Users`، ثم نفّذ الاستعلام التالي مرة واحدة مع بريد الحساب الذي أنشأته:

```sql
update public.profiles
set
  role = 'admin'::public.app_role,
  is_active = true,
  department_id = null,
  updated_at = now()
where lower(email) = lower('owner@example.com');
```

تحقق من ظهوره كمدير فعال:

```sql
select full_name, email, role, is_active
from public.profiles
where lower(email) = lower('owner@example.com');
```

بعد ذلك يستطيع المدير دعوة بقية المستخدمين من صفحة إدارة المستخدمين. لا تحذف حسابًا لتعطيله؛ غيّر `is_active` حتى تبقى بياناته التاريخية محفوظة.

### 3. فحص المخطط والسياسات

بعد تطبيق الترحيلات وإنشاء المدير، شغّل محتوى الملف التالي في SQL Editor:

```text
supabase/verify_runtime_alignment.sql
```

أو انسخه على macOS:

```bash
pbcopy < "supabase/verify_runtime_alignment.sql"
```

يجب أن يعيد عدة صفوف وأن تكون قيمة `passed` مساوية لـ`true` في جميعها. الفحص للقراءة فقط ولا يعدّل البيانات.

### 4. إعداد متغيرات البيئة

أنشئ `.env.local` ولا ترفعه إلى Git:

```dotenv
NEXT_PUBLIC_DATA_MODE=supabase
NEXT_PUBLIC_APP_URL=http://localhost:3000

NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_REPLACE_ME

SUPABASE_SECRET_KEY=sb_secret_REPLACE_ME
```

يمكن الحصول على القيم من زر `Connect` أو من `Project Settings > API Keys`:

| المتغير | القيمة التي توضع فيه | أين يُستخدم؟ | هل هو سري؟ |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | رابط المشروع | المتصفح والخادم | لا |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | المفتاح الحديث `Publishable` | المتصفح | لا، لكنه لا يغني عن RLS |
| `SUPABASE_SECRET_KEY` | المفتاح الحديث `Secret` | Route Handler على الخادم | نعم، يتجاوز RLS |
| `NEXT_PUBLIC_APP_URL` | أصل رابط التطبيق من دون مسار، مثل `http://localhost:3000` | بناء رابط الدعوة | لا |

يدعم الكود أيضًا اسمي `NEXT_PUBLIC_SUPABASE_ANON_KEY` و`SUPABASE_SERVICE_ROLE_KEY` للمشاريع القديمة، لكن المفاتيح الحديثة هي الاختيار الافتراضي.

أعد تشغيل الخادم بعد أي تغيير لمتغيرات `NEXT_PUBLIC_*`. وضع التطوير المحلي الآمن يستخدم Mock ولا يقرأ اتصال Supabase:

```bash
npm run dev
```

ولاختبار Staging محليًا بعد إنشاء مشروعه المستقل وملء `.env.staging.local`:

```bash
npm run dev:staging
```

ثم افتح [http://localhost:3001/login](http://localhost:3001/login) وسجّل الدخول بحساب Demo الموجود في Supabase Staging. الأمر يتحقق من اسم `mirsad-staging` قبل التشغيل، ويمسح أي مفتاح Production موروث من العملية.

## المصادقة ودعوات المستخدمين

يستخدم تسجيل الدخول البريد وكلمة المرور من Supabase Auth. يستعيد التطبيق الجلسة المحفوظة، لكنه لا يسمح بالدخول إلا إذا كان سجل `public.profiles` موجودًا وفعالًا ودوره صالحًا.

### إعداد روابط الرجوع

من Supabase Dashboard افتح `Authentication > URL Configuration` ثم اضبط:

- في مشروع Supabase Staging فقط، `Site URL` محليًا: `http://localhost:3001`.
- أضف إلى `Redirect URLs`: `http://localhost:3001/auth/callback`.
- في الإنتاج استبدل الرابط بعنوان النطاق الفعلي وأضف `https://YOUR_DOMAIN/auth/callback` حرفيًا.

المسار `/auth/callback` منفذ فعليًا: يعالج رابط الدعوة بنمط PKCE أو الرابط الضمني، يتحقق من الحساب الفعال، يزيل الرموز المؤقتة من شريط العنوان، ثم يطلب من المستخدم تعيين كلمة مرور قبل نقله إلى لوحة دوره.

### مسار الدعوة الآمن

عند إضافة مستخدم في وضع Supabase، تستدعي الواجهة `POST /api/admin/invite`. هذا المسار:

- يتحقق من JWT الخاص بالمدير.
- يتأكد على الخادم أن صاحب الجلسة Admin فعال.
- يتحقق من الحقول ومن القسم الأساسي وجميع الأقسام الإضافية عند اختيار دور مشرف أو موظف.
- يحفظ عضويات الأقسام المتعددة في `profile_departments` بعد نجاح إنشاء الحساب.
- يرسل دعوة Supabase إلى البريد مع الرجوع إلى `/auth/callback`.
- يستخدم `SUPABASE_SECRET_KEY` على الخادم فقط.

إذا لم يوجد المفتاح السري، يبقى تسجيل الدخول وCRUD العاديان ممكنين، لكن إرسال الدعوات الإدارية يفشل. لا ترسل المفتاح السري في محادثة، ولا تضعه في مكون Client أو `localStorage` أو أي متغير يبدأ بـ`NEXT_PUBLIC_`.

> في بيئة إنتاج حقيقية، يفضّل إعداد SMTP مخصص في Supabase لتفادي حدود البريد التجريبي وتحسين وصول الدعوات.

## Google Login مستقبلًا

واجهة الرجوع `/auth/callback` جاهزة، لكن زر بدء Google OAuth ما زال عنصرًا مستقبليًا وغير مفعل. عند إكماله:

1. أنشئ OAuth Client في Google Cloud.
2. أضف رابط Supabase التالي إلى Google Authorized redirect URIs:

   ```text
   https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback
   ```

3. فعّل Google من `Supabase > Authentication > Providers` وضع Client ID وClient Secret هناك فقط.
4. أبقِ نطاق التطبيق و`/auth/callback` ضمن Supabase Redirect URLs.
5. اربط زر الدخول بـ`signInWithOAuth({ provider: "google" })` مع `redirectTo` الصحيح.

دخول Google لا يمنح دورًا إداريًا تلقائيًا؛ يظل الملف غير فعال حتى يفعّله مدير النظام ويحدد دوره وقسمه.

## تحديث حالات التأخير يوميًا باستخدام Supabase Cron

تحدّث مشغلات قاعدة البيانات التأخير عند كل كتابة. ولكي تتحول المهام التي تجاوزت موعدها من دون حدوث أي تعديل، أنشئ Job ليليًا من `Integrations > Cron` في Supabase Dashboard.

اسم مقترح للوظيفة:

```text
mirsad-nightly-status-refresh
```

الجدول التالي يشغّلها الساعة `00:10` بتوقيت الرياض؛ صيغة Cron هنا بتوقيت UTC، لذلك تساوي `21:10` UTC في اليوم السابق:

```text
10 21 * * *
```

ضع SQL التالي في الوظيفة:

```sql
select public.refresh_overdue_tasks();
select public.refresh_goal_statuses();
```

يمكن أيضًا إنشاؤها من SQL Editor بعد تفعيل امتداد `pg_cron`:

```sql
select cron.schedule(
  'mirsad-nightly-status-refresh',
  '10 21 * * *',
  $$
    select public.refresh_overdue_tasks();
    select public.refresh_goal_statuses();
  $$
);
```

راقب أول تشغيل من صفحة History. لا تضع مفتاح Supabase السري داخل أمر Cron؛ الدالتان تعملان داخل قاعدة البيانات وتتحققان من صلاحية منفذ العملية.

## النشر على Vercel

المشروع قابل للبناء كـNext.js قياسي على Vercel، بينما يستخدم أمر `npm run build` محليًا أداة Vinext الخاصة ببيئة المعاينة الآمنة. لا تربط Vercel بقاعدة Production من فروع التجربة. راجع [دليل البيئات](docs/ENVIRONMENTS.md) قبل إنشاء المشروع:

1. ارفع المشروع إلى مستودع Git خاص واربطه بمشروع جديد في Vercel.
2. اختر Framework Preset: `Next.js`، وإصدار Node.js: `22.x`.
3. اجعل Install Command هو `npm install`.
4. استخدم Build Command: `npm run build:vercel`، واترك Output Directory فارغًا ليستخدم Vercel مجلد `.next` تلقائيًا.
5. لنسخة Staging أضف في `Settings > Environment Variables` قيم مشروع `mirsad-staging` المستقل فقط:

   ```dotenv
   NEXT_PUBLIC_APP_ENV=staging
   NEXT_PUBLIC_DATA_MODE=supabase
   NEXT_PUBLIC_APP_URL=https://YOUR_STAGING_DOMAIN
   NEXT_PUBLIC_SUPABASE_URL=https://YOUR_STAGING_PROJECT_REF.supabase.co
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_REPLACE_ME
   STAGING_SUPABASE_SECRET_KEY=sb_secret_REPLACE_ME
   STAGING_SUPABASE_PROJECT_REF=YOUR_STAGING_PROJECT_REF
   ```

6. لا تضع `STAGING_DATABASE_URL` أو `STAGING_DEMO_DEFAULT_PASSWORD` في Vercel؛ هذه متغيرات محلية لأوامر الترحيل والـSeed فقط. أضف `STAGING_SUPABASE_SECRET_KEY` إلى مشروع Vercel التجريبي كمتغير خادمي مشفر فقط، ولا تضعه مطلقًا في متغير يبدأ بـ`NEXT_PUBLIC_`.
7. بعد النشر المصرح به، حدّث `NEXT_PUBLIC_APP_URL` إلى رابط Staging النهائي وأعد النشر لأن متغيرات `NEXT_PUBLIC_*` تُضمّن وقت البناء.
8. في مشروع Supabase Staging فقط، أضف رابط التطبيق و`/auth/callback` إلى `Authentication > URL Configuration`.
9. اختبر تسجيل الدخول والدعوات والصلاحيات على بيانات Staging التجريبية قبل اعتماد أي دمج إلى `main`.

تغييرات متغيرات Vercel لا تؤثر على نشر سابق؛ يجب تنفيذ Redeploy بعد التعديل.

## الصلاحيات وRLS

- `super_admin`: إدارة المنصة والأدوار الحساسة والإعدادات. لا يرى أهداف الموظفين أو مهامهم افتراضيًا، ويحتاج إلى جلسة دعم مؤقتة بسبب مسجل للوصول إلى مساحة العمل.
- `admin`: مسؤول النظام؛ يدير الحسابات التشغيلية والأقسام والهيكل وحد الأهداف، ولا يرى الأهداف أو المهام أو التقارير أو الإعدادات الحساسة.
- `hr`: يعرض السجل الوظيفي ومؤشرات الأداء المجمعة ويعدل الاسم والمسمى والأقسام، دون الاطلاع على عناوين المهام أو ملاحظاتها.
- `management`: قراءة جميع الأقسام والأهداف والمهام والتقارير دون تعديل.
- `department_supervisor`: قراءة وتعديل أهداف ومهام قسمه فقط، وإسناد المهام إلى موظفي ومشرفي قسم المهمة أو إلى جميع المستخدمين التشغيليين النشطين عندما يفعّل مدير النظام هذا الخيار.
- `employee`: يرى المهام المسندة له فقط ولو كان عضوًا في أكثر من قسم، ويستطيع تحديث حالة التنفيذ إلى بدء أو تعليق أو إكمال دون تعديل بيانات المهمة أو إسنادها أو حذفها.
- المستخدم `is_active=false` لا يمر من سياسات القراءة أو الكتابة، وتبقى بياناته التاريخية محفوظة.
- دور `anon` لا يملك صلاحيات على جداول التطبيق.
- الأرشفة والحذف المنطقي لا يحذفان السجل التاريخي ماديًا.

يجري فحص الصلاحية في الخادم للعمليات المميزة، إضافة إلى RLS؛ إخفاء رابط أو زر في الواجهة ليس حاجز أمان.

## قواعد الأسرار

- المفتاح `Publishable` أو `anon` عام ومخصص للعميل، وتأتي الحماية من Auth وRLS.
- المفتاح `Secret` أو `service_role` يتجاوز RLS ويجب أن يبقى على الخادم فقط.
- لا تضع Slack Webhook في جدول مقروء من المتصفح؛ عند تنفيذ التكامل يُحفظ في متغير خادمي أو Supabase Vault.
- لا ترفع `.env.local` إلى Git. يسمح المستودع برفع `.env.example` فقط لأنه لا يحتوي قيمًا حقيقية.
- إذا ظهر المفتاح السري في سجل أو مستودع أو محادثة، ألغِه وأنشئ مفتاحًا جديدًا ثم أعد النشر.

## الانتقال من Mock إلى Supabase

1. شغّل الترحيل `001` ثم `002`.
2. أنشئ أول `super_admin` وفعّله، ثم أنشئ حساب `admin` مستقلًا لإدارة المستخدمين عند الحاجة.
3. شغّل `supabase/verify_runtime_alignment.sql` وتأكد أن جميع النتائج `true`.
4. أضف متغيرات البيئة واضبط روابط Auth.
5. غيّر `NEXT_PUBLIC_DATA_MODE` من `mock` إلى `supabase` وأعد التشغيل.
6. اختبر الأدوار الستة، وخاصة عزل مسؤول المستخدمين وHR عن مساحة العمل، ومنع المشرف من الوصول إلى قسم آخر، وحصر الموظف في مهامه المسندة.
7. فعّل Cron، ثم اختبر Preview قبل Production.

بيانات Demo الموجودة في `localStorage` لا تُرفع تلقائيًا إلى Supabase؛ الوضعان منفصلان عمدًا. إذا احتجت نقل بيانات حقيقية، نفّذ استيرادًا خادميًا مدروسًا بدل نسخ تخزين المتصفح مباشرة.

## روابط رسمية مفيدة

- [مفاتيح Supabase الحديثة والقديمة](https://supabase.com/docs/guides/getting-started/api-keys)
- [إعداد Redirect URLs في Supabase Auth](https://supabase.com/docs/guides/auth/redirect-urls)
- [Supabase Cron](https://supabase.com/docs/guides/cron)
- [متغيرات البيئة في Vercel](https://vercel.com/docs/environment-variables)

## ملاحظات النطاق الحالي

- إرسال Slack الفعلي غير منفذ؛ صفحة الإعداد تعرض البنية المستقبلية فقط.
- Google OAuth غير مفعل بعد، بينما دعوات البريد وكلمة المرور ومسار الرجوع منفذة في وضع Supabase.
- النظام مخصص لشركة واحدة.
- المنطقة الزمنية الافتراضية هي `Asia/Riyadh`، ويبدأ عرض التقويم العام يوم السبت.
- الأسابيع مرقمة سنويًا من 1 إلى 52 أو 53، وتبدأ يوم السبت وتنتهي يوم الجمعة. يبدأ الأسبوع الأول في 1 يناير وقد يكون جزئيًا حتى أول جمعة.
- أسماء الشهور عربية والأرقام إنجليزية، بالصيغة: `الأسبوع 33 — من 8 أغسطس إلى 14 أغسطس 2026`.
- فلتر الشهر يعرض الأسابيع السنوية المتقاطعة معه، بما فيها الأسبوع الذي يمتد بين شهرين.
