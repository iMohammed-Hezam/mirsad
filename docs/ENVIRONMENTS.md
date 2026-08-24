# بيئات مِرصد ومسار النشر الآمن

## الحدود

- `development`: تشغيل محلي؛ يستخدم `mock` افتراضيًا ويمكن ربطه بقاعدة تطوير مستقلة.
- `staging`: نسخة Demo مشتركة؛ تستخدم مشروع Supabase اسمه `mirsad-staging` فقط.
- `production`: النسخة المعتمدة للمستخدمين؛ لا تلمسها أوامر Staging الموجودة في المشروع.

أمر `npm run db:push` العام معطل عمدًا. أوامر قاعدة Staging تعمل بقائمة بيضاء، وتتحقق من اسم المشروع الحقيقي عبر Supabase CLI قبل فتح اتصال PostgreSQL. CI مخصص للفحص ولا يملك أي أسرار أو أوامر قاعدة بيانات.

أمرا `npm run dev` و`npm run build` يفرضان `development + mock` ويمسحان مفاتيح Production وStaging من عملية التشغيل، حتى لو كانت موجودة في جلسة الطرفية. يعمل التطوير المحلي على `http://localhost:3000` فقط. لتشغيل Staging محليًا بعد إنشائه استخدم `npm run dev:staging`؛ وهو يتحقق من الاسم الحقيقي للمشروع أولًا ثم يعمل على `http://localhost:3001` فقط. إذا كان أحد المنفذين مستخدمًا يفشل التشغيل بوضوح بدل الانتقال إلى منفذ آخر.

لا تحتفظ بملف Production باسم `.env.local` داخل نسخة العمل الخاصة بـStaging. احفظه خارج المستودع بصلاحيات خاصة، ولا تُعده إلا داخل نسخة عمل Production منفصلة وعند وجود موافقة صريحة.

## الفروع

```text
feature/*
↓
staging
↓
Demo
↓
اختبار الموظفين
↓
اعتماد مالك النظام
↓
main
↓
Production
```

- نقطة الأساس الحالية: `baseline/pre-staging-2026-08-01`.
- فرع Demo الدائم: `staging`.
- لا يدمج `staging` إلى `main` إلا بعد اعتماد صريح.

## إنشاء Supabase Staging — إجراء مالك النظام

1. افتح Supabase Dashboard واختر **New project**.
2. استخدم الاسم الدقيق `mirsad-staging`.
3. اختر كلمة مرور قاعدة قوية ومنطقة مناسبة، ولا تستخدم كلمة مرور Production.
4. انتظر حتى تصبح حالة المشروع `ACTIVE_HEALTHY`.
5. من **Connect** أو **Project Settings → API Keys** احصل على:
   - Project URL.
   - Publishable key.
   - Secret key الخادمي.
   - Project reference.
   - PostgreSQL connection string، مع ترميز الأحرف الخاصة في كلمة المرور.
6. انسخ `.env.staging.example` إلى `.env.staging.local` محليًا واملأ قيم Staging فقط. الملف المحلي مستبعد من Git.
7. لا ترسل Secret key أو Database URL في GitHub أو المحادثات.

بعد تجهيز المشروع، راجع الهدف ثم نفذ بالترتيب:

```bash
npm run db:staging:status
npm run db:staging:check
```

يجب أن يذكر الفحص مشروع `mirsad-staging` فقط. لتطبيق الترحيلات بعد المراجعة، غيّر محليًا:

```dotenv
ALLOW_STAGING_MIGRATIONS=YES_I_CONFIRM_STAGING
```

ثم:

```bash
npm run db:staging:push
npm run db:staging:status
npm run db:staging:seed
```

ينشئ Seed حسابات وهمية بنطاق بريد محجوز `.invalid`، ومشرفًا وموظفًا لكل قسم، وأهدافًا ومهامًا عربية. لا يقرأ Seed أي صف من Production ولا يقبل المفتاح العام `SUPABASE_SECRET_KEY`؛ بل يحتاج `STAGING_SUPABASE_SECRET_KEY` مستقلًا.

## إدارة بيانات Demo من الواجهة

بعد تطبيق migration الخاص بأدوات Demo على `mirsad-staging`، تظهر لمدير النظام داخل صفحة **إعداد وتشغيل النظام** أداتان في Staging فقط:

- **إعادة ضبط وتعبئة بيانات Demo:** تمسح النشاط التشغيلي ثم تنشئ أهدافًا ومهامًا تجريبية مرتبة.
- **مسح نشاط Demo:** تمسح الأهداف والمهام والإسنادات والمؤقتات وسجل الأحداث وتترك النسخة فارغة.

العمليتان لا تحذفان مستخدمي Auth أو ملفات `profiles` أو الأقسام أو عضويات المستخدمين أو إعدادات النظام. الخادم يرفض العملية ما لم تكن البيئة `staging` والرابط مطابقًا لـ`STAGING_SUPABASE_PROJECT_REF`، كما ترفض قاعدة البيانات التنفيذ ما لم يكن المنفذ مديرًا نشطًا وتحمل الإعدادات وسم `staging-demo`.

## Authentication في Staging

بعد معرفة رابط Vercel Staging افتح:

`Supabase Staging → Authentication → URL Configuration`

واضبط:

- **Site URL:** `https://YOUR_STAGING_DOMAIN`
- **Redirect URL:** `https://YOUR_STAGING_DOMAIN/auth/callback`

لا تضف رابط Demo إلى مشروع Production، ولا تستخدم رابط Production في مشروع Staging. دعوات البريد في Staging تستخدم `NEXT_PUBLIC_APP_URL` المستقل.

### أمان Credentials في Smoke Tests

- يُمنع قراءة أو تسلسل قيمة `input[type="password"]`.
- يُمنع إنشاء DOM snapshot بعد تعبئة حقل كلمة المرور.
- لا تطبع أو تنسخ Credentials من `.env.staging.local` أو غيره من ملفات Environment.
- بعد تعبئة Credential، تحقق فقط من URL وظهور الصفحة وحالة النجاح أو الفشل.
- يجب حجب قيم `password` و`token` و`secret` و`authorization` من السجلات ومخرجات الاختبار والتقرير النهائي.
- استخدم حساب Staging منخفض الصلاحية للفحص متى ما أمكن، ولا تستخدم Production credentials في Browser automation.

## تجهيز Vercel Staging — دون Production

1. استورد مستودع GitHub `iMohammed-Hezam/mirsad` كمشروع Vercel جديد باسم `mirsad-staging`.
2. اجعل **Production Branch** داخل هذا المشروع هو `staging`؛ كلمة Production هنا تخص مشروع Vercel التجريبي فقط.
3. Framework: `Next.js`، وNode.js: `22.x`.
4. سيقرأ Vercel `vercel.json` ويشغل `npm run build:vercel`.
5. أضف إلى Environment Variables الخاصة بهذا المشروع فقط:
   - `NEXT_PUBLIC_APP_ENV=staging`
   - `NEXT_PUBLIC_DATA_MODE=supabase`
   - `NEXT_PUBLIC_APP_URL`
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `STAGING_SUPABASE_SECRET_KEY`
   - `STAGING_SUPABASE_PROJECT_REF`
6. لا تضف `STAGING_DATABASE_URL` أو كلمة مرور Demo إلى Vercel؛ هذه خاصة بالتهيئة المحلية فقط. مفتاح `STAGING_SUPABASE_SECRET_KEY` يضاف كمتغير خادمي مشفر داخل مشروع Vercel التجريبي وحده، ولا يبدأ اسمه بـ`NEXT_PUBLIC_` ولا يظهر في المتصفح.
7. لا تنفذ أول Deployment قبل اكتمال Supabase Staging وRedirect URLs.

كل بناء Staging يعرض شارة `نسخة تجريبية`. بناء Vercel يفشل إذا كان رابط التطبيق محليًا، أو إذا لم يتطابق Project URL مع مرجع Staging، أو إذا كانت المتغيرات المطلوبة ناقصة.
