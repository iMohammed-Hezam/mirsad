import {
  differenceInCalendarDays,
  getQuarterForMonth,
  getMonthWeekPeriod,
  getWeekDayFromDate,
  recalculateStoreMetrics,
} from "../../lib/calculations";
import type {
  DataStore,
  DemoAccount,
  Department,
  Goal,
  GoalStatus,
  GoalType,
  Task,
  TaskPriority,
  TaskStatus,
  User,
} from "../../types";

const SCHEMA_VERSION = 16;

export const DEMO_PASSWORDS = {
  superAdmin: "Platform123!",
  admin: "Admin123!",
  hr: "HrDemo123!",
  management: "Manage123!",
  supervisor: "Dept123!",
  employee: "Employee123!",
} as const;

export const demoAccounts: DemoAccount[] = [
  {
    label: "مدير المنصة",
    description: "إدارة المنصة ووضع الدعم المراقب",
    email: "platform@mirsad.local",
    password: DEMO_PASSWORDS.superAdmin,
    role: "super_admin",
    userId: "usr-admin",
  },
  {
    label: "مسؤول المستخدمين",
    description: "إضافة الحسابات ودعوتها وتعطيلها فقط",
    email: "admin@mirsad.local",
    password: DEMO_PASSWORDS.admin,
    role: "admin",
    userId: "usr-user-admin",
  },
  {
    label: "الموارد البشرية",
    description: "بيانات الموظفين وملخص الأداء دون محتوى المهام",
    email: "hr@mirsad.local",
    password: DEMO_PASSWORDS.hr,
    role: "hr",
    userId: "usr-hr",
  },
  {
    label: "الإدارة العامة",
    description: "عرض شامل للوحات والتقارير من دون صلاحية تعديل",
    email: "management@mirsad.local",
    password: DEMO_PASSWORDS.management,
    role: "management",
    userId: "usr-management",
  },
  {
    label: "مشرف التسويق",
    description: "إدارة أهداف ومهام قسم التسويق فقط",
    email: "marketing@mirsad.local",
    password: DEMO_PASSWORDS.supervisor,
    role: "department_supervisor",
    userId: "usr-marketing-supervisor",
  },
  {
    label: "موظفة التسويق",
    description: "عرض المهام المسندة وتحديث حالتها فقط",
    email: "noura.marketing@mirsad.local",
    password: DEMO_PASSWORDS.employee,
    role: "employee",
    userId: "usr-marketing-coordinator",
  },
];

interface DepartmentBlueprint {
  id: string;
  name: string;
  slug: string;
  description: string;
  color: string;
  people: [string, string];
  emails: [string, string];
  goalTitles: {
    annual: string;
    quarterly: string;
    monthly: string;
    weekly: string;
    previous: string;
    archived: string;
  };
  taskTitles: [string, string, string, string, string, string, string];
}

const BLUEPRINTS: DepartmentBlueprint[] = [
  {
    id: "dept-marketing",
    name: "التسويق",
    slug: "marketing",
    description: "إدارة المحتوى والحملات ونمو القنوات التسويقية",
    color: "#2F80ED",
    people: ["سارة العتيبي", "نورة الحربي"],
    emails: ["marketing@mirsad.local", "noura.marketing@mirsad.local"],
    goalTitles: {
      annual: "رفع مساهمة القنوات الرقمية في المبيعات",
      quarterly: "تحسين كفاءة الحملات الإعلانية للربع الحالي",
      monthly: "زيادة التفاعل مع المحتوى خلال الشهر",
      weekly: "تنفيذ خطة المحتوى والحملات الأسبوعية",
      previous: "تحسين معدل التحويل في صفحات الهبوط",
      archived: "توحيد الهوية البصرية للحملات",
    },
    taskTitles: [
      "مراجعة أداء الحملات الإعلانية",
      "إعداد خطة المحتوى الأسبوعية",
      "كتابة محتوى الرسائل الترويجية",
      "جدولة منشورات منصات التواصل",
      "تحليل مصادر الزيارات للموقع",
      "تحديث لوحة مؤشرات الحملة",
      "مراجعة المواد الإبداعية الجديدة",
    ],
  },
  {
    id: "dept-operations",
    name: "التشغيل",
    slug: "operations",
    description: "ضبط جودة التشغيل ورفع كفاءة تنفيذ الطلبات",
    color: "#2E8B57",
    people: ["خالد القحطاني", "فيصل الشهري"],
    emails: ["operations@mirsad.local", "faisal.operations@mirsad.local"],
    goalTitles: {
      annual: "رفع كفاءة العمليات وتقليل زمن تنفيذ الطلبات",
      quarterly: "خفض حالات التعثر التشغيلي",
      monthly: "تحسين الالتزام بخطة التشغيل اليومية",
      weekly: "متابعة جاهزية التشغيل للأسبوع",
      previous: "معالجة أسباب تأخر تنفيذ الطلبات",
      archived: "إعادة توثيق إجراءات التشغيل الأساسية",
    },
    taskTitles: [
      "مراجعة خطة التشغيل الأسبوعية",
      "تحديث قائمة الطلبات ذات الأولوية",
      "قياس زمن تنفيذ الطلبات",
      "معالجة حالات التعثر التشغيلي",
      "التأكد من جاهزية فرق المناوبات",
      "توثيق ملاحظات الجودة اليومية",
      "إعداد ملخص أداء نهاية الأسبوع",
    ],
  },
  {
    id: "dept-warehouse",
    name: "المستودع",
    slug: "warehouse",
    description: "إدارة المخزون والجرد وتجهيز الشحنات",
    color: "#D99A1E",
    people: ["أحمد الزهراني", "بدر العنزي"],
    emails: ["warehouse@mirsad.local", "badr.warehouse@mirsad.local"],
    goalTitles: {
      annual: "رفع دقة المخزون وتقليل النواقص",
      quarterly: "خفض المنتجات الواقعة تحت حد الطلب",
      monthly: "تحسين دقة الجرد الدوري",
      weekly: "استكمال جرد الأصناف الحرجة",
      previous: "تنظيم مناطق التخزين سريعة الحركة",
      archived: "تطبيق ترميز موحد لأرفف المستودع",
    },
    taskTitles: [
      "جرد المنتجات ذات المخزون المنخفض",
      "مطابقة الكميات مع سجل النظام",
      "تجهيز قائمة إعادة الطلب",
      "مراجعة سلامة مواقع التخزين",
      "فرز الأصناف سريعة الحركة",
      "تحديث تقرير فروقات الجرد",
      "تسليم قائمة الشحنات الجاهزة",
    ],
  },
  {
    id: "dept-technology",
    name: "التقني",
    slug: "technology",
    description: "تطوير الأنظمة ودعم استمرارية الخدمات التقنية",
    color: "#6B5DD3",
    people: ["عبدالعزيز الدوسري", "محمد السبيعي"],
    emails: ["technology@mirsad.local", "mohammed.tech@mirsad.local"],
    goalTitles: {
      annual: "رفع استقرار الأنظمة والخدمات الرقمية",
      quarterly: "تقليل البلاغات التقنية المتكررة",
      monthly: "تحسين زمن الاستجابة للحوادث",
      weekly: "معالجة البلاغات التقنية المفتوحة",
      previous: "تحديث إجراءات النسخ الاحتياطي",
      archived: "ترقية البنية التحتية للشبكة الداخلية",
    },
    taskTitles: [
      "معالجة البلاغات التقنية المفتوحة",
      "مراجعة سجل أخطاء النظام",
      "اختبار النسخ الاحتياطي الدوري",
      "تحديث حزم الأمان للخوادم",
      "تحسين مراقبة الخدمات الحرجة",
      "توثيق حلول الأعطال المتكررة",
      "مراجعة جاهزية خطة الاستعادة",
    ],
  },
  {
    id: "dept-customer-service",
    name: "خدمة العملاء",
    slug: "customer-service",
    description: "متابعة تجربة العملاء والاستجابة للطلبات والبلاغات",
    color: "#0D9488",
    people: ["ريم الغامدي", "هدى السلمي"],
    emails: ["customers@mirsad.local", "huda.customers@mirsad.local"],
    goalTitles: {
      annual: "رفع رضا العملاء وتعزيز تكرار الطلبات",
      quarterly: "تقليل زمن الاستجابة لطلبات العملاء",
      monthly: "إغلاق البلاغات ضمن اتفاقية الخدمة",
      weekly: "متابعة طلبات العملاء المتأخرة",
      previous: "رفع معدل الحل من أول تواصل",
      archived: "توحيد قوالب الردود على الاستفسارات",
    },
    taskTitles: [
      "متابعة طلبات العملاء المتأخرة",
      "مراجعة البلاغات عالية الأولوية",
      "الاتصال بالعملاء ذوي الحالات المفتوحة",
      "تحليل أسباب تكرار الشكاوى",
      "تحديث قاعدة الردود المعتمدة",
      "قياس متوسط زمن الاستجابة",
      "إعداد تقرير رضا العملاء الأسبوعي",
    ],
  },
  {
    id: "dept-printing",
    name: "الطباعة",
    slug: "printing",
    description: "إنتاج المطبوعات وملصقات الشحن ومراقبة الجودة",
    color: "#D64545",
    people: ["يوسف المطيري", "ماجد الشمري"],
    emails: ["printing@mirsad.local", "majed.printing@mirsad.local"],
    goalTitles: {
      annual: "رفع جودة المطبوعات وتقليل الهدر",
      quarterly: "خفض إعادة الطباعة الناتجة عن الأخطاء",
      monthly: "تحسين الالتزام بجدول أوامر الطباعة",
      weekly: "تجهيز ملصقات الشحن للأسبوع",
      previous: "معايرة معدات الطباعة الرئيسية",
      archived: "توحيد قوالب ملصقات الشحن",
    },
    taskTitles: [
      "تجهيز ملصقات الشحن",
      "مراجعة أوامر الطباعة الجديدة",
      "معايرة الألوان للطلبات الخاصة",
      "فحص جودة الدفعة المطبوعة",
      "حصر استهلاك مواد الطباعة",
      "جدولة الصيانة الوقائية للطابعات",
      "تسليم المطبوعات لقسم التشغيل",
    ],
  },
  {
    id: "dept-caravan-operations",
    name: "التشغيل الكراوان",
    slug: "caravan-operations",
    description: "تشغيل وتجهيز وحدات الكراوان ومتابعة جاهزيتها",
    color: "#8B5E3C",
    people: ["عبدالله الشهراني", "راشد اليامي"],
    emails: ["caravan@mirsad.local", "rashed.caravan@mirsad.local"],
    goalTitles: {
      annual: "رفع جاهزية وحدات الكراوان للتشغيل",
      quarterly: "تقليل ملاحظات التسليم والصيانة",
      monthly: "إنهاء خطط التجهيز ضمن المواعيد",
      weekly: "متابعة جاهزية وحدات الكراوان",
      previous: "تحسين آلية فحص الوحدات قبل التسليم",
      archived: "إنشاء سجل صيانة موحد للوحدات",
    },
    taskTitles: [
      "فحص جاهزية وحدات الكراوان",
      "متابعة ملاحظات الصيانة المفتوحة",
      "تحديث جدول تسليم الوحدات",
      "التأكد من توفر مواد التجهيز",
      "تنسيق زيارات فريق الصيانة",
      "توثيق نتائج فحص السلامة",
      "إعداد تقرير الجاهزية الأسبوعي",
    ],
  },
];

function localDate(year: number, monthIndex: number, day: number): Date {
  return new Date(year, monthIndex, day, 12, 0, 0, 0);
}

function addDays(date: Date, amount: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + amount);
  return result;
}

function addMonths(date: Date, amount: number): Date {
  return localDate(date.getFullYear(), date.getMonth() + amount, 1);
}

function toDateString(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function atHour(date: Date, hour = 9): string {
  return `${toDateString(date)}T${String(hour).padStart(2, "0")}:00:00.000Z`;
}

function createDepartments(createdAt: string): Department[] {
  return BLUEPRINTS.map((blueprint, index) => ({
    id: blueprint.id,
    name: blueprint.name,
    slug: blueprint.slug,
    description: blueprint.description,
    color: blueprint.color,
    supervisionMode: "single",
    isActive: true,
    displayOrder: index + 1,
    createdAt,
    updatedAt: createdAt,
  }));
}

function createUsers(createdAt: string): User[] {
  const users: User[] = [
    {
      id: "usr-admin",
      fullName: "مها الراشد",
      email: "platform@mirsad.local",
      username: "platform.admin",
      role: "super_admin",
      departmentId: null,
      departmentIds: [],
      jobTitle: "مديرة المنصة",
      avatarUrl: null,
      taskTimerEnabled: false,
      crossDepartmentRoutingOverride: "inherit",
      directRoutingDepartmentIds: [],
      isActive: true,
      lastLoginAt: null,
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: "usr-user-admin",
      fullName: "عمر المنصور",
      email: "admin@mirsad.local",
      username: "admin",
      role: "admin",
      departmentId: null,
      departmentIds: [],
      jobTitle: "مسؤول حسابات المستخدمين",
      avatarUrl: null,
      taskTimerEnabled: false,
      crossDepartmentRoutingOverride: "inherit",
      directRoutingDepartmentIds: [],
      isActive: true,
      lastLoginAt: null,
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: "usr-hr",
      fullName: "هند العتيبي",
      email: "hr@mirsad.local",
      username: "hr",
      role: "hr",
      departmentId: null,
      departmentIds: [],
      jobTitle: "أخصائية موارد بشرية",
      avatarUrl: null,
      taskTimerEnabled: false,
      crossDepartmentRoutingOverride: "inherit",
      directRoutingDepartmentIds: [],
      isActive: true,
      lastLoginAt: null,
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: "usr-management",
      fullName: "ناصر السالم",
      email: "management@mirsad.local",
      username: "management",
      role: "management",
      departmentId: null,
      departmentIds: [],
      jobTitle: "مدير الإدارة العامة",
      avatarUrl: null,
      taskTimerEnabled: false,
      crossDepartmentRoutingOverride: "inherit",
      directRoutingDepartmentIds: [],
      isActive: true,
      lastLoginAt: null,
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: "usr-management-analyst",
      fullName: "لينا الخطيب",
      email: "lina.management@mirsad.local",
      username: "lina.management",
      role: "management",
      departmentId: null,
      departmentIds: [],
      jobTitle: "محللة أداء",
      avatarUrl: null,
      taskTimerEnabled: false,
      crossDepartmentRoutingOverride: "inherit",
      directRoutingDepartmentIds: [],
      isActive: true,
      lastLoginAt: null,
      createdAt,
      updatedAt: createdAt,
    },
  ];

  BLUEPRINTS.forEach((blueprint) => {
    users.push(
      {
        id: `usr-${blueprint.slug}-supervisor`,
        fullName: blueprint.people[0],
        email: blueprint.emails[0],
        username: `${blueprint.slug}.supervisor`,
        role: "department_supervisor",
        departmentId: blueprint.id,
        departmentIds: [blueprint.id],
        jobTitle: `مشرف ${blueprint.name}`,
        avatarUrl: null,
        taskTimerEnabled: false,
        crossDepartmentRoutingOverride: "inherit",
        directRoutingDepartmentIds: [],
        isActive: true,
        lastLoginAt: null,
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: `usr-${blueprint.slug}-coordinator`,
        fullName: blueprint.people[1],
        email: blueprint.emails[1],
        username: `${blueprint.slug}.coordinator`,
        role: "employee",
        departmentId: blueprint.id,
        departmentIds: [blueprint.id],
        jobTitle: `موظف ${blueprint.name}`,
        avatarUrl: null,
        taskTimerEnabled: false,
        crossDepartmentRoutingOverride: "inherit",
        directRoutingDepartmentIds: [],
        isActive: true,
        lastLoginAt: null,
        createdAt,
        updatedAt: createdAt,
      },
    );
  });

  return users;
}

interface GoalDates {
  year: number;
  quarter: 1 | 2 | 3 | 4;
  month: number;
  week: number;
  annualStart: string;
  annualEnd: string;
  quarterStart: string;
  quarterEnd: string;
  monthStart: string;
  monthEnd: string;
  weekStart: string;
  weekEnd: string;
  previousMonthStart: string;
  previousMonthEnd: string;
}

function getGoalDates(referenceDate: Date): GoalDates {
  const year = referenceDate.getFullYear();
  const month = referenceDate.getMonth() + 1;
  const quarter = getQuarterForMonth(month);
  const weekPeriod = getMonthWeekPeriod(referenceDate);
  const quarterStartMonth = (quarter - 1) * 3;
  const monthEndDate = localDate(year, month, 0);
  const quarterEndDate = localDate(year, quarterStartMonth + 3, 0);
  const previousMonthDate = addMonths(referenceDate, -1);

  return {
    year,
    quarter,
    month,
    week: weekPeriod.weekNumber,
    annualStart: `${year}-01-01`,
    annualEnd: `${year}-12-31`,
    quarterStart: toDateString(localDate(year, quarterStartMonth, 1)),
    quarterEnd: toDateString(quarterEndDate),
    monthStart: toDateString(localDate(year, referenceDate.getMonth(), 1)),
    monthEnd: toDateString(monthEndDate),
    weekStart: weekPeriod.startDate,
    weekEnd: weekPeriod.endDate,
    previousMonthStart: toDateString(
      localDate(previousMonthDate.getFullYear(), previousMonthDate.getMonth(), 1),
    ),
    previousMonthEnd: toDateString(
      localDate(previousMonthDate.getFullYear(), previousMonthDate.getMonth() + 1, 0),
    ),
  };
}

function goalRecord(
  blueprint: DepartmentBlueprint,
  suffix: string,
  title: string,
  type: GoalType,
  dates: GoalDates,
  startDate: string,
  endDate: string,
  createdAt: string,
  options: {
    parentGoalId?: string | null;
    year?: number;
    quarter?: 1 | 2 | 3 | 4 | null;
    month?: number | null;
    weekNumber?: number | null;
    status?: GoalStatus;
    archivedAt?: string | null;
  } = {},
): Goal {
  return {
    id: `goal-${blueprint.slug}-${suffix}`,
    title,
    description: `تحقيق تقدم قابل للقياس في ${title} ومتابعة النتائج خلال الفترة المحددة.`,
    type,
    year: options.year ?? dates.year,
    quarter: options.quarter ?? (type === "annual" ? null : dates.quarter),
    month: options.month ?? (type === "monthly" || type === "weekly" ? dates.month : null),
    weekNumber: options.weekNumber ?? (type === "weekly" ? dates.week : null),
    departmentId: blueprint.id,
    ownerId: `usr-${blueprint.slug}-supervisor`,
    parentGoalId: options.parentGoalId ?? null,
    startDate,
    endDate,
    status: options.status ?? "in_progress",
    approvalStatus: "approved",
    submittedAt: createdAt,
    submittedBy: "usr-admin",
    approvedAt: createdAt,
    approvedBy: "usr-admin",
    approvalNote: null,
    taskCount: 0,
    completedTaskCount: 0,
    progress: 0,
    archivedAt: options.archivedAt ?? null,
    deletedAt: null,
    createdBy: "usr-admin",
    createdAt,
    updatedAt: createdAt,
  };
}

function createGoals(referenceDate: Date, createdAt: string): Goal[] {
  const dates = getGoalDates(referenceDate);
  const previousMonth = new Date(`${dates.previousMonthStart}T12:00:00`);
  const previousMonthNumber = previousMonth.getMonth() + 1;
  const previousMonthQuarter = getQuarterForMonth(previousMonthNumber);

  return BLUEPRINTS.flatMap((blueprint, index) => {
    const annualId = `goal-${blueprint.slug}-annual`;
    const quarterlyId = `goal-${blueprint.slug}-quarterly`;
    const monthlyId = `goal-${blueprint.slug}-monthly`;
    const archivedAt = atHour(addDays(referenceDate, -120), 14);
    const goals: Goal[] = [
      goalRecord(
        blueprint,
        "annual",
        blueprint.goalTitles.annual,
        "annual",
        dates,
        dates.annualStart,
        dates.annualEnd,
        createdAt,
      ),
      goalRecord(
        blueprint,
        "quarterly",
        blueprint.goalTitles.quarterly,
        "quarterly",
        dates,
        dates.quarterStart,
        dates.quarterEnd,
        createdAt,
        { parentGoalId: annualId },
      ),
      goalRecord(
        blueprint,
        "monthly",
        blueprint.goalTitles.monthly,
        "monthly",
        dates,
        dates.monthStart,
        dates.monthEnd,
        createdAt,
        { parentGoalId: quarterlyId },
      ),
      goalRecord(
        blueprint,
        "weekly",
        blueprint.goalTitles.weekly,
        "weekly",
        dates,
        dates.weekStart,
        dates.weekEnd,
        createdAt,
        { parentGoalId: monthlyId },
      ),
      goalRecord(
        blueprint,
        "previous-month",
        blueprint.goalTitles.previous,
        "monthly",
        dates,
        dates.previousMonthStart,
        dates.previousMonthEnd,
        createdAt,
        {
          parentGoalId: quarterlyId,
          year: previousMonth.getFullYear(),
          quarter: previousMonthQuarter,
          month: previousMonthNumber,
        },
      ),
      goalRecord(
        blueprint,
        "archived",
        blueprint.goalTitles.archived,
        "annual",
        dates,
        `${dates.year - 1}-01-01`,
        `${dates.year - 1}-12-31`,
        createdAt,
        {
          year: dates.year - 1,
          status: "archived",
          archivedAt,
          quarter: null,
          month: null,
          weekNumber: null,
        },
      ),
    ];

    if (index < 2) {
      goals.push(
        goalRecord(
          blueprint,
          "cancelled",
          index === 0 ? "تجربة قناة إعلانية غير مناسبة" : "تغيير آلية مناوبة التشغيل",
          "monthly",
          dates,
          dates.monthStart,
          dates.monthEnd,
          createdAt,
          { status: "cancelled", parentGoalId: quarterlyId },
        ),
      );
    }

    return goals;
  });
}

interface TaskOptions {
  id: string;
  title: string;
  date: Date;
  dueDate?: Date;
  goalId: string;
  department: DepartmentBlueprint;
  status: TaskStatus;
  priority: TaskPriority;
  createdAt: string;
  completedAt?: string | null;
  multipleAssignees?: boolean;
  archivedAt?: string | null;
}

function taskRecord(options: TaskOptions): Task {
  const supervisorId = `usr-${options.department.slug}-supervisor`;
  const coordinatorId = `usr-${options.department.slug}-coordinator`;
  const dueDate = options.dueDate ?? options.date;
  return {
    id: options.id,
    title: options.title,
    notes: `متابعة ${options.title} وتوثيق النتيجة في نهاية اليوم.`,
    day: getWeekDayFromDate(options.date),
    plannedDate: toDateString(options.date),
    dueDate: toDateString(dueDate),
    departmentId: options.department.id,
    parentTaskId: null,
    requestingDepartmentId: options.department.id,
    executingDepartmentId: options.department.id,
    responsibleSupervisorId: supervisorId,
    requestedExecutingDepartmentId: null,
    routingStatus: "not_required",
    routingSubmittedAt: null,
    routingReviewedAt: null,
    routingReviewedBy: null,
    routingNote: null,
    executionMode: "employee",
    progress: options.status === "completed" ? 100 : 0,
    detailTaskCount: 0,
    completedDetailTaskCount: 0,
    goalId: options.goalId,
    assigneeIds: options.multipleAssignees
      ? [supervisorId, coordinatorId]
      : [options.id.length % 2 === 0 ? supervisorId : coordinatorId],
    priority: options.priority,
    status: options.status,
    approvalStatus: "approved",
    submittedAt: options.createdAt,
    reviewedAt: options.createdAt,
    reviewedBy: supervisorId,
    approvalNote: null,
    completedAt:
      options.status === "completed"
        ? (options.completedAt ?? atHour(options.date, 15))
        : null,
    timerEnabled: false,
    estimatedMinutes: 60,
    delayDays: 0,
    archivedAt: options.archivedAt ?? null,
    deletedAt: null,
    createdBy: supervisorId,
    createdAt: options.createdAt,
    updatedAt: options.completedAt ?? options.createdAt,
  };
}

function createTasks(referenceDate: Date, createdAt: string): Task[] {
  const weekPeriod = getMonthWeekPeriod(referenceDate);
  const [weekStartYear, weekStartMonth, weekStartDay] = weekPeriod.startDate
    .split("-")
    .map(Number);
  const weekStart = localDate(weekStartYear, weekStartMonth - 1, weekStartDay);
  const weekLength = differenceInCalendarDays(
    weekPeriod.endDate,
    weekPeriod.startDate,
  ) + 1;
  const previousMonth = addMonths(referenceDate, -1);
  const previousMonthStart = localDate(
    previousMonth.getFullYear(),
    previousMonth.getMonth(),
    1,
  );
  const statuses: TaskStatus[] = [
    "completed",
    "completed",
    "in_progress",
    "not_started",
    "on_hold",
    "in_progress",
    "cancelled",
  ];
  const priorities: TaskPriority[] = [
    "high",
    "medium",
    "high",
    "medium",
    "low",
    "high",
    "low",
  ];

  return BLUEPRINTS.flatMap((blueprint, departmentIndex) => {
    const weeklyGoalId = `goal-${blueprint.slug}-weekly`;
    const monthlyGoalId = `goal-${blueprint.slug}-monthly`;
    const quarterlyGoalId = `goal-${blueprint.slug}-quarterly`;
    const annualGoalId = `goal-${blueprint.slug}-annual`;
    const previousGoalId = `goal-${blueprint.slug}-previous-month`;
    const archivedGoalId = `goal-${blueprint.slug}-archived`;

    const weeklyTasks = blueprint.taskTitles.map((title, dayIndex) => {
      const date = addDays(weekStart, dayIndex % weekLength);
      const completedAt =
        dayIndex === 1
          ? atHour(addDays(date, 1), 11)
          : dayIndex === 0
            ? atHour(date, 14)
            : null;
      return taskRecord({
        id: `task-${blueprint.slug}-week-${dayIndex + 1}`,
        title,
        date,
        goalId: weeklyGoalId,
        department: blueprint,
        status: statuses[(dayIndex + departmentIndex) % statuses.length],
        priority: priorities[(dayIndex + departmentIndex) % priorities.length],
        createdAt,
        completedAt,
        multipleAssignees: dayIndex === 2,
      });
    });

    const monthlyDates = [
      localDate(referenceDate.getFullYear(), referenceDate.getMonth(), 3),
      localDate(referenceDate.getFullYear(), referenceDate.getMonth(), 8),
      localDate(referenceDate.getFullYear(), referenceDate.getMonth(), 15),
    ];
    const monthlyTasks = [
      taskRecord({
        id: `task-${blueprint.slug}-monthly-1`,
        title: `مراجعة مؤشر ${blueprint.goalTitles.monthly}`,
        date: monthlyDates[0],
        goalId: monthlyGoalId,
        department: blueprint,
        status: "completed",
        priority: "medium",
        createdAt,
      }),
      taskRecord({
        id: `task-${blueprint.slug}-monthly-2`,
        title: "تحديث خطة التحسين الشهرية",
        date: monthlyDates[1],
        goalId: monthlyGoalId,
        department: blueprint,
        status: departmentIndex % 3 === 0 ? "completed" : "overdue",
        priority: "high",
        createdAt,
        completedAt:
          departmentIndex % 3 === 0 ? atHour(addDays(monthlyDates[1], 2), 12) : null,
        multipleAssignees: true,
      }),
      taskRecord({
        id: `task-${blueprint.slug}-monthly-3`,
        title: "اعتماد ملخص النتائج الشهرية",
        date: monthlyDates[2],
        goalId: monthlyGoalId,
        department: blueprint,
        status: "not_started",
        priority: "medium",
        createdAt,
      }),
    ];

    const quarterTaskDate = localDate(referenceDate.getFullYear(), referenceDate.getMonth(), 2);
    const quarterlyTasks = [0, 1].map((itemIndex) =>
      taskRecord({
        id: `task-${blueprint.slug}-quarter-${itemIndex + 1}`,
        title:
          itemIndex === 0
            ? "مراجعة مستهدفات الربع مع فريق القسم"
            : "تنفيذ مبادرة تحسين الأداء الربعية",
        date: addDays(quarterTaskDate, itemIndex * 5),
        goalId: quarterlyGoalId,
        department: blueprint,
        status:
          departmentIndex % 2 === 0 || itemIndex === 0 ? "completed" : "in_progress",
        priority: itemIndex === 0 ? "medium" : "high",
        createdAt,
        multipleAssignees: itemIndex === 0,
      }),
    );

    const annualTask = taskRecord({
      id: `task-${blueprint.slug}-annual-1`,
      title: "قياس التقدم في المستهدف السنوي",
      date: localDate(referenceDate.getFullYear(), referenceDate.getMonth(), 1),
      goalId: annualGoalId,
      department: blueprint,
      status: departmentIndex === 0 || departmentIndex === 3 ? "completed" : "in_progress",
      priority: "high",
      createdAt,
      multipleAssignees: true,
    });

    const previousTasks = [0, 1].map((itemIndex) => {
      const date = addDays(previousMonthStart, 8 + itemIndex * 8);
      const shouldComplete = departmentIndex % 3 === 0 || itemIndex === 0;
      return taskRecord({
        id: `task-${blueprint.slug}-previous-${itemIndex + 1}`,
        title:
          itemIndex === 0
            ? "تنفيذ الإجراء التحسيني للفترة السابقة"
            : "إغلاق ملاحظات مراجعة الفترة السابقة",
        date,
        goalId: previousGoalId,
        department: blueprint,
        status: shouldComplete ? "completed" : "overdue",
        priority: itemIndex === 0 ? "medium" : "high",
        createdAt,
        completedAt: shouldComplete ? atHour(date, 16) : null,
      });
    });

    const archivedDate = localDate(referenceDate.getFullYear() - 1, 9, 20);
    const archivedTask = taskRecord({
      id: `task-${blueprint.slug}-archived-1`,
      title: "توثيق نتيجة المبادرة المؤرشفة",
      date: archivedDate,
      goalId: archivedGoalId,
      department: blueprint,
      status: "completed",
      priority: "low",
      createdAt: atHour(archivedDate, 8),
      completedAt: atHour(archivedDate, 13),
      archivedAt: atHour(addDays(archivedDate, 30), 10),
    });

    return [
      ...weeklyTasks,
      ...monthlyTasks,
      ...quarterlyTasks,
      annualTask,
      ...previousTasks,
      archivedTask,
    ];
  });
}

export function createSeedData(referenceDate: Date = new Date()): DataStore {
  const safeReference = localDate(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate(),
  );
  const createdAt = atHour(addDays(safeReference, -180), 8);
  const departments = createDepartments(createdAt);
  const users = createUsers(createdAt);
  const rawGoals = createGoals(safeReference, createdAt);
  const rawTasks = createTasks(safeReference, createdAt);
  const recalculated = recalculateStoreMetrics(rawGoals, rawTasks, safeReference);

  return {
    schemaVersion: SCHEMA_VERSION,
    users,
    departments,
    goals: recalculated.goals,
    goalApprovalEvents: [],
    notifications: [],
    tasks: recalculated.tasks,
    taskApprovalEvents: [],
    taskRoutingEvents: [],
    timeEntries: [],
    timePauses: [],
    nonCompletionReports: [],
    taskActivityEvents: [],
    taskMessages: [],
    taskThreadReads: [],
    supportAccessSessions: [],
    settings: {
      id: "settings-primary",
      systemName: "مِرصد",
      companyName: "شركة آفاق الأعمال",
      timezone: "Asia/Riyadh",
      locale: "ar",
      weekStartsOn: 6,
      goalLimitPerPeriod: 15,
      goalApprovalEnabled: true,
      goalApproverMode: "management",
      goalApproverIds: [],
      supervisorAssigneeVisibility: "department_only",
      taskTimerEnabled: false,
      crossDepartmentRoutingMode: "management_approval",
      dateFormat: "dd/MM/yyyy",
      archive: {
        autoArchiveEnabled: false,
        archiveAfterDays: 90,
      },
      slackEnabled: false,
      slackNotifications: {
        assignment: true,
        dueMorning: true,
        completion: true,
        overdue: true,
      },
      version: "0.1.0-demo",
      createdAt,
      updatedAt: createdAt,
    },
  };
}

export function cloneSeedData(referenceDate: Date = new Date()): DataStore {
  return createSeedData(referenceDate);
}

/** لقطة جاهزة للاستيراد في القصص والاختبارات؛ المزود نفسه يستدعي createSeedData. */
export const seedData = createSeedData();
