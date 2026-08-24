# Mirsad Engineering Workflow Rules

هذه التعليمات إلزامية لأي عمل داخل Repository:

`iMohammed-Hezam/mirsad`

الهدف:
الحفاظ على فصل واضح بين التطوير اليومي، إصلاح الأخطاء، الميزات، والـStructural Refactor.

## 1. Mandatory Preflight Before Any Code Change

قبل تعديل أي ملف يجب دائمًا:

1. معرفة Current Branch.
2. معرفة Current HEAD.
3. فحص Working Tree.
4. تصنيف المهمة.
5. التأكد أن الفرع الحالي مناسب للمهمة.

إذا كان HEAD أو Working Tree غير متوقع:
STOP BEFORE EDITING.

لا تستخدم تلقائيًا:
- git reset
- git clean
- git checkout --
- force push
- rebase
- أي أمر قد يحذف أو يعيد كتابة عمل المستخدم.

## 2. Task Classification

قبل أي تعديل صنف الطلب إلى أحد الأنواع:

- bugfix
- feature
- ui-ux
- content
- refactor
- database
- infrastructure
- documentation
- test

إذا كان الطلب يجمع أكثر من نوع، افصل التغييرات قدر الإمكان.

## 3. Daily Development vs Refactor

أي طلب يومي مثل:

- عدّل الصفحة
- في مشكلة هنا
- غير هذا الزر
- الفلتر ما يشتغل
- عدل التقرير
- أضف ميزة
- حسن الواجهة
- عدل نص
- أصلح Bug

يعتبر تطويرًا يوميًا وليس Structural Refactor، إلا إذا قال المستخدم صراحة إنه جزء من خطة الـRefactor.

لا تنفذ تطويرًا يوميًا داخل فرع الـRefactor.

## 4. Refactor Branch Rule

الفرع:

`refactor/codebase-architecture-v1`

مخصص فقط للـStructural Refactor المعتمد.

ممنوع خلطه مع:

- Bug fixes
- Features
- UI changes
- Content changes
- Database fixes
- Infrastructure changes
- تغييرات تشغيلية يومية

إذا كنت على فرع الـRefactor ووصل طلب تطوير يومي:
لا تعدل الملفات مباشرة على هذا الفرع.

## 5. Branch Strategy

المصدر الافتراضي للتطوير اليومي هو أحدث:

`staging`

استخدم فروعًا مستقلة:

Bug fix:
`fix/<short-description>`

Feature:
`feature/<short-description>`

UI/UX:
`ui/<short-description>`

Documentation:
`docs/<short-description>`

Database:
`db/<short-description>`

Refactor:
`refactor/<scope>`

لا تنشئ الفرع أو تنتقل إليه إلا إذا كانت المهمة الحالية تطلب تنفيذ التعديل فعليًا.

## 6. Existing Work Safety

إذا كان Working Tree غير نظيف:

- افحص التغييرات أولًا.
- لا تكتب فوق عمل موجود لم تفهمه.
- لا تحذف التغييرات.
- لا تعمل Stash أو Reset تلقائي.
- إذا كانت التغييرات تخص مهمة أخرى، توقف وأبلغ المستخدم.

## 7. Commit Discipline

كل Commit يمثل مسؤولية واحدة واضحة.

أمثلة صحيحة:

`fix(tasks): correct weekly filter`
`feat(goals): add approval filter`
`ui(dashboard): adjust performance cards`
`refactor(data): split data context contracts`
`test(tasks): characterize routing behavior`

ممنوع خلط:

- Refactor + Bug Fix
- Refactor + UI Change
- Refactor + Feature
- Formatting شامل + Logic change
- Database change + Structural refactor

إلا إذا كان الفصل غير ممكن تقنيًا، ويجب توضيح السبب.

## 8. Structural Refactor Rules

أثناء الـStructural Refactor يجب الحفاظ على:

- نفس UI.
- نفس Routes.
- نفس URLs.
- نفس Roles.
- نفس Permissions.
- Mock Mode.
- Supabase Mode.
- `useData()` compatibility أثناء الانتقال.
- `SupabaseDataAdapter` compatibility أثناء الانتقال.
- نفس Runtime behavior.

ممنوع أثناء Structural Refactor:

- تغيير RLS.
- تغيير RPC signatures.
- تغيير Database schema.
- تعديل Migrations.
- إضافة Backend جديد.
- تحويل المشروع إلى Microservices.
- إعادة كتابة المشروع من الصفر.
- خلط Bug fixes مع دفعات الـRefactor.

## 9. Database Rule

أي تغيير في:

- supabase/migrations/
- RLS
- RPC
- PostgreSQL Functions
- Triggers
- Schema

يجب أن يكون مهمة وفرعًا مستقلًا.

إذا اكتشفت مشكلة Database أثناء Refactor:
سجلها فقط ولا تصلحها داخل نفس دفعة الـRefactor.

## 10. Quality Gate

بعد أي دفعة تعديل كود:

1. راجع git diff.
2. تحقق أن التغييرات داخل نطاق المهمة فقط.
3. تحقق من عدم وجود Secrets.
4. شغّل lint.
5. شغّل typecheck.
6. شغّل unit tests.
7. شغّل build الآمن.
8. شغّل rendered HTML tests.
9. نفذ Smoke Test موجه للجزء المتأثر عند الحاجة.
10. تحقق أن Migrations لم تتغير إذا لم تكن المهمة Database.

إذا فشل فحص:
توقف ولا توسع نطاق المهمة تلقائيًا.

## 11. Testing Rule

بعد كل دفعة كود:
اختبر الجزء المتأثر.

بعد نهاية Phase:
اختبر المسارات الرئيسية بشكل أوسع.

قبل Push أو PR:
نفذ Full Quality Gate.

إذا كانت التغييرات تمس Supabase behavior:
اختبر على Staging المعزول فقط بعد التحقق من البيئة.

لا تستخدم Production للتجربة.

## 12. Vercel Safety

قبل Push لفرع قد ينشئ Preview Deployment:

- تحقق أن Vercel Preview معزول عن Production.
- لا تفترض أن Preview آمن تلقائيًا.
- لا تستخدم Production Supabase في Preview.
- لا تغير Environment Variables دون طلب صريح.
- لا تنفذ Deployment يدويًا دون طلب.

## 13. Production Safety

ممنوع تلقائيًا:

- Push إلى main.
- Merge إلى main.
- Production Deployment.
- Production Database changes.
- Production migrations.
- استخدام Production secrets للتجربة.

أي عملية Production تحتاج طلبًا صريحًا من المستخدم.

## 14. Unexpected Git State

إذا وجدت:

- HEAD غير متوقع.
- Commit غير معروف.
- Branch مختلف.
- Working Tree غير نظيف.
- Merge أو Rebase غير متوقع.

لا تحاول إصلاح الحالة تلقائيًا.

افحصها أولًا وأبلغ المستخدم قبل أي Git write.

## 15. Refactor Continuation Rule

إذا كان الطلب يتابع خطة الـRefactor المعتمدة، مثل:

- Batch 1B
- Adapter modularization
- Domain hooks
- Feature decomposition
- AppShell decomposition
- Route registry

فاعتبره Refactor.

قبل التنفيذ:
تحقق من الفرع والـHEAD المعتمدين للمرحلة الحالية.

## 16. Daily Change Integration

التطوير اليومي يكون:

`staging`
→ `fix/*` أو `feature/*` أو `ui/*`
→ Tests
→ PR إلى `staging`

بعد Merge إلى staging:

لا تنسخ التغيير يدويًا إلى Refactor.

اجعل دمج تحديثات staging إلى Refactor مهمة مستقلة ومراجعة.

## 17. Final Report After Every Change

بعد كل مهمة تعديل، اكتب للمستخدم:

- Task classification.
- Branch used.
- Starting HEAD.
- Ending HEAD.
- Files modified.
- Tests executed.
- Test results.
- Commit created or not.
- Push performed or not.
- PR created or not.
- Database operations performed.
- Deployment performed.
- Any follow-up required.

لا تدّع تنفيذ شيء لم يتم التحقق منه فعليًا.

## 18. Credential Safety in Browser Tests

أثناء Smoke Tests وأتمتة المتصفح:

- لا تقرأ أو تسلسل قيمة `input[type="password"]`.
- لا تلتقط DOM snapshot بعد تعبئة حقل كلمة المرور.
- لا تطبع Credentials من ملفات Environment المحلية.
- بعد حقن Credential لا يُسمح إلا بالتحقق من URL والظهور وحالة النجاح أو الفشل.
- احجب قيم `password` و`token` و`secret` و`authorization` من مخرجات الاختبار والتقارير دائمًا.
- استخدم حساب Staging منخفض الصلاحية متى ما سمح سيناريو الاختبار.
- لا تستخدم Production credentials في Browser automation مطلقًا.
