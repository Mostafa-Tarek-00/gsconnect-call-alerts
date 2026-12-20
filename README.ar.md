# GSConnect Call Alerts

إضافة أصلية لـ **GNOME Shell (إصدار 45 حتى 50)** مكتوبة بالكامل بـ **GJS (ESModules)**، تعرض **نافذة مكالمة واردة** أو **بانر علوي ثابت (Pinned Floating Banner)** فوق كل النوافذ (حتى على **Wayland**) عند وصول مكالمة هاتفية من أي هاتف Android متصل عبر **GSConnect**، مع **أيقونة في الشريط العلوي (Top Bar Tray)**، و**توجيه ذكي وآمن لصوت الرنين**، و**قواعد تنبيه مخصصة لتطبيقات الهاتف** (مثل MacroDroid وWhatsApp وSMS).

> Read the full technical documentation in English: [README.md](README.md) · [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## صور الإضافة (Screenshots)

| نافذة المكالمات الواردة (غير معطّلة للشاشة) | البانر المثبّت (Pinned Banner) وقائمة الـ Top Bar |
|---|---|
| ![نافذة المكالمات الواردة](docs/screenshots/01-call-overlay.png) | ![البانر المثبت وقائمة الشريط العلوي](docs/screenshots/02-pinned-banner-and-tray.png) |

| الإعدادات — تخصيص الألوان والمعاينة الحية | الإعدادات — قواعد تنبيه تطبيقات الموبايل |
|---|---|
| ![إعدادات المظهر](docs/screenshots/03-prefs-appearance.png) | ![قواعد تنبيه تطبيقات الموبايل](docs/screenshots/04-prefs-alerts.png) |

---

## المتطلبات الأساسية (إيه اللي لازم يتسطّب وإيه اللي مش مطلوب؟)

| المكون | الحالة | التوضيح |
|---|---|---|
| **GNOME Shell 45 – 50** | **إجباري** | تعمل على Wayland وX11 على Ubuntu وFedora وArch وDebian وMac الشغال بلينكس (Intel وApple Silicon عبر Asahi Linux). |
| **إضافة GSConnect** لـ GNOME | **إجباري** | لازم تكون متسطّبة ومفعّلة داخل GNOME (`gsconnect@andyholmes.github.io`). **لا تستخدم تطبيق `kdeconnect` العادي لسطح المكتب** لأن GSConnect هي البديل الأصلي لـ GNOME وبتتعارض معه. |
| **تطبيق KDE Connect** على Android | **إجباري** | من Google Play أو F-Droid وربطه مع GSConnect. |
| **أدوات الصوت (`pactl` + `pw-play` أو `paplay`)** | **موصى بها** | موجودة غالباً افتراضياً مع PipeWire/PulseAudio لتشغيل النغمة والتحكم الآمن في الصوت (لو غير موجودة، الشاشة تشتغل بدون مشاكل مع تنبيه واضح). |
| **إضافات المتصفح (Chrome / Firefox)** | **غير مطلوبة** | لا تحتاج إضافة GSConnect للمتصفح إطلاقاً، ولا تحتاج إضافة GNOME للمتصفح إلا اختيارياً لو حابب التثبيت من موقع `extensions.gnome.org` عبر المتصفح. |

---

## أهم المميزات

1. **وضعان لعرض المكالمات (غير معطّلين للنظام أبداً):**
   - **Overlay Window (الافتراضي):** نافذة متوسّطة مش بتفرض `F11` ولا بتقفل الـ Top Bar أو برامجك، مع أزرار **Minimize**، **Maximize / Restore**، و**Full Screen (`F11`)**، و**دعم الشاشات المتعددة** (`Active` / `Primary` / `All`)، و**عدّاد ثواني حي** (`Ringing • MM:SS`).
   - **Pinned Floating Banner:** بانر علوي ثابت لا يختفي عند تمرير الماوس ويفضل ظاهر حتى تضغط `×` أو تكتم الموبايل أو توسّعه للنافذة الكاملة.
   - أزرار التحكم: **إغلاق** (`Esc`)، **كتم/تشغيل نغمة اللابتوب**، و**كتم الموبايل + اللابتوب** (يظهر ديناميكياً عند دعم `muteCall`).
2. **إدارة صوت ذكية وآمنة:**
   - افتراضي آمن **25%** لسماعة اللابتوب (وحد أقصى 100%، مع خيار متقدم للرفع حتى **200%** بتحذير واضح)، و**50%** للسماعات الخارجية بحد أقصى دائم **100%**.
   - اكتشاف ديناميكي لسماعة اللابتوب و3.5mm والبلوتوث والـ USB/Type-C (يشمل لابتوبات Intel/AMD SOF وMacBooks على Linux/Asahi) مع استعادة كاملة للمخرج والصوت والكتم بعد الانتهاء أو حتى بعد أي Crash.
3. **قواعد تنبيه مخصصة لتطبيقات الموبايل (`Preferences → Alerts`):**
   - تدعم **Pinned Banner** أو **Overlay Window** لأي تطبيق أندرويد (مثل **MacroDroid** أو جهات اتصال معينة على **WhatsApp** أو **SMS**) مع قائمة 10 تطبيقات جاهزة، اختيار من آخر الإشعارات، فلترة `Include` / `Exclude`، لوجو وألوان ونغمة مخصصة، منع التكرار (Cooldown)، زرار **Test**، و**Export / Import JSON**.
   - **ملحوظة لمستخدمي MacroDroid:** تطبيق KDE Connect على Android يتجاهل الإشعارات الثابتة غير القابلة للمسح (`Ongoing`)؛ تأكد من **إلغاء** خيار `"Prevent notification from being cleared"` في أكشن **Display Notification** وتفعيل التطبيق في **Notification Sync** داخل KDE Connect.
4. **تخصيص المظهر ومعاينة حية (`Preferences → Appearance`):**
   - بطاقة معاينة لحظية + زرار **Preview Full Overlay**، 5 ثيمات جاهزة، اختيار أي ألوان (مع ضبط التباين تلقائياً)، واختيار صورة خلفية مع التحكم في التعتيم.
5. **سجل المكالمات المحلي الاختياري (`Preferences → History`):**
   - **مغلق افتراضياً للخصوصية**؛ عند تفعيله يحفظ المكالمات الواردة (`Answered` / `Missed`) واختيارياً الصادرة (`Outgoing`) مع اسم المتصل، الموبايل، التاريخ، **مدة الرنين**، و**مدة المكالمة** محلياً في `~/.local/share/gsconnect-call-overlay/call-history.json` (مع استبعاد مكالمات التجربة).
   - يدعم حد حفظ افتراضي **200 مكالمة** أو أي حد مخصص (`10–10,000`) أو **غير محدود (Unlimited)**، مع بحث وفلترة وإحصائيات وحذف وتصدير **CSV / JSON**.

---

## التثبيت من المصدر

```bash
make install
```
ثم على **Wayland** اعمل **Log out → Log in** وفعّل الإضافة:
```bash
gnome-extensions enable gsconnect-call-overlay@mostafa-tarek-00.github.io
gnome-extensions prefs gsconnect-call-overlay@mostafa-tarek-00.github.io
```

للتحقق وتشغيل الاختبارات وتجهيز ملف الرفع على `extensions.gnome.org`:
```bash
make check
make test
make pack
```

---

## الرخصة

GNU General Public License v3.0 — راجع [LICENSE](LICENSE).
