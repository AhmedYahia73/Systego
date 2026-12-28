# دليل الفرونت إند: تفعيل الطباعة عبر QZ Tray

## 1) الفكرة باختصار (وإمتى تنادي كل API)

الـ endpoint بتاع الـ Checkout:
```
POST https://bcknd.systego.net/api/admin/pos/sales
```
**مش بيرجّع** الـ certificate ولا الـ signature — هو بيرجّع بيانات الفاتورة و `printer_settings` بس.

تفعيل QZ Tray بيتم على **مرحلتين منفصلتين**:

| التوقيت | الـ API اللي يتنادى | الهدف |
|---|---|---|
| **عند فتح شاشة الـ POS** (مرة واحدة قبل أول طباعة) | `GET /api/admin/qztray/cert` | جلب الشهادة الرقمية وتمريرها لـ `qz.security.setCertificatePromise` |
| **تلقائيًا من QZ Tray** (وقت الاتصال أو قبل الطباعة) | `POST /api/admin/qztray/sign` *(أو `GET /api/admin/qztray/sign?request=...`)* | توقيع الطلب بـ `SHA512` عشان QZ يثق في الموقع ويطبع من غير popup |
| **عند الضغط على Checkout** | `POST /api/admin/pos/sales` | حفظ البيع واستلام `sale` + `items` + `store` + `printer_settings`، وبعدها مباشرةً تنادي `qz.print(...)` |

```mermaid
sequenceDiagram
    participant FE as Frontend (POS)
    participant BE as Backend (Systego)
    participant QZ as QZ Tray (Desktop)

    Note over FE,QZ: 1. عند فتح شاشة الـ POS (مرة واحدة)
    FE->>FE: تهيئة setCertificatePromise & setSignaturePromise
    FE->>QZ: qz.websocket.connect()
    QZ->>FE: اطلب الشهادة
    FE->>BE: GET /api/admin/qztray/cert (Bearer Token)
    BE-->>FE: text/plain (Certificate)
    FE-->>QZ: الشهادة

    Note over FE,QZ: 2. عند الضغط على Checkout
    FE->>BE: POST /api/admin/pos/sales
    BE-->>FE: { store, printer_settings, sale, items, pricing_details }
    FE->>QZ: qz.print(config, data)
    QZ->>FE: وقّع الرسالة (toSign)
    FE->>BE: POST /api/admin/qztray/sign { data: toSign } (Bearer Token)
    BE-->>FE: text/plain (Base64 SHA512 Signature)
    FE-->>QZ: التوقيع
    QZ-->>FE: تمت الطباعة
```

---

## 2) الـ APIs المتاحة في الباك إند

> **مهم جدًا:** الاتنين endpoints محميين بـ auth middleware (`authenticated`, `authorizeRoles("admin", "superadmin")`, `requireActiveTenant`, `enforceWarehouseScope`).
> لازم تبعت هيدر:
> ```
> Authorization: Bearer <JWT_TOKEN>
> ```

### أ) جلب الشهادة (Certificate)
```http
GET https://bcknd.systego.net/api/admin/qztray/cert
Authorization: Bearer <token>
```
- **Response:** `200 OK`
- **Content-Type:** `text/plain` (الشهادة كنص خام، مش JSON)

### ب) توقيع الطلب (Sign)
**الطريقة المفضلة (POST):**
```http
POST https://bcknd.systego.net/api/admin/qztray/sign
Authorization: Bearer <token>
Content-Type: application/json

{
  "data": "<toSign_string_from_qz>"
}
```

**بديل مدعوم (GET):**
```http
GET https://bcknd.systego.net/api/admin/qztray/sign?request=<toSign_string_from_qz>
Authorization: Bearer <token>
```
*(الباك إند بيقبل `body.data` أو `query.data` أو `query.request`.)*

- **Response:** `200 OK`
- **Content-Type:** `text/plain` (التوقيع `base64` كنص خام، مش JSON)
- **Algorithm:** `SHA512`

---

## 3) التجهيز (Installation)

1. على جهاز الكاشير: لازم برنامج **QZ Tray** يكون متثبت وشغال في الخلفية.
2. في مشروع الفرونت:
```bash
npm install qz-tray
```

---

## 4) كود جاهز للربط (`qzService.ts`)

```ts
import qz from "qz-tray";

const QZ_BASE_URL = "https://bcknd.systego.net/api/admin/qztray";

let securityConfigured = false;

/**
 * 1) تهيئة الشهادة والتوقيع — تتنادى مرة واحدة قبل qz.websocket.connect()
 */
export function setupQzSecurity(getToken: () => string | null) {
  if (securityConfigured) return;

  qz.security.setSignatureAlgorithm("SHA512");

  // جلب الشهادة من الباك إند
  qz.security.setCertificatePromise((resolve, reject) => {
    const token = getToken();
    if (!token) return reject(new Error("Missing auth token for QZ cert"));

    fetch(`${QZ_BASE_URL}/cert`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    })
      .then((res) => {
        if (!res.ok) throw new Error(`QZ cert failed: ${res.status}`);
        return res.text();
      })
      .then(resolve)
      .catch(reject);
  });

  // توقيع الطلبات من الباك إند (QZ بينادي الدالة دي لوحده عند الحاجة)
  qz.security.setSignaturePromise((toSign) => (resolve, reject) => {
    const token = getToken();
    if (!token) return reject(new Error("Missing auth token for QZ sign"));

    fetch(`${QZ_BASE_URL}/sign`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ data: toSign }),
    })
      .then((res) => {
        if (!res.ok) throw new Error(`QZ sign failed: ${res.status}`);
        return res.text();
      })
      .then(resolve)
      .catch(reject);
  });

  securityConfigured = true;
}

/**
 * 2) التأكد إن الاتصال مع برنامج QZ Tray مفتوح
 */
export async function ensureQzConnection(getToken: () => string | null) {
  setupQzSecurity(getToken);

  if (!qz.websocket.isActive()) {
    await qz.websocket.connect();
  }
}

/**
 * 3) إنشاء config للطابعة من printer_settings الراجعة من /api/admin/pos/sales
 */
export type PrinterSettings = {
  printer_type?: "USB" | "Network" | "IP" | string;
  printer_IP?: string | null;
  printer_port?: number | string | null;
  Printer_name?: string | null;
};

export async function getPrinterConfig(printerSettings?: PrinterSettings | null) {
  // لو الطابعة Network / IP
  if (printerSettings?.printer_IP) {
    const port = Number(printerSettings.printer_port) || 9100;
    return qz.configs.create({
      host: printerSettings.printer_IP,
      port,
    });
  }

  // لو الطابعة USB وليها اسم محدد من الإعدادات
  if (printerSettings?.Printer_name) {
    return qz.configs.create(printerSettings.Printer_name);
  }

  // Fallback: الطابعة الافتراضية على الويندوز
  const defaultPrinter = await qz.printers.getDefault();
  return qz.configs.create(defaultPrinter);
}

/**
 * 4) تنفيذ الطباعة (مثال HTML Receipt)
 */
export async function printReceiptHtml(
  html: string,
  printerSettings: PrinterSettings | null | undefined,
  getToken: () => string | null,
) {
  await ensureQzConnection(getToken);
  const config = await getPrinterConfig(printerSettings);

  const data = [
    {
      type: "pixel",
      format: "html",
      flavor: "plain",
      data: html,
    },
  ];

  await qz.print(config, data);
}
```

---

## 5) الاستخدام في الـ Checkout

```ts
// 1. عند تحميل صفحة الـ POS (يفضل)
useEffect(() => {
  ensureQzConnection(() => localStorage.getItem("token")).catch((err) => {
    console.warn("QZ Tray not connected yet:", err);
  });
}, []);

// 2. عند الضغط على Checkout
async function handleCheckout(payload: any) {
  const token = localStorage.getItem("token");

  const res = await fetch("https://bcknd.systego.net/api/admin/pos/sales", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    // اعرض رسالة الخطأ للمستخدم
    return;
  }

  const result = await res.json();
  // شكل printer_settings اللي راجع من الباك إند:
  // { printer_type, printer_IP, printer_port, Printer_name }
  const { store, printer_settings, sale, items, pricing_details } = result.data;

  // ابني الـ HTML بتاع الفاتورة من (store, sale, items, pricing_details)
  const receiptHtml = buildReceiptHtml({ store, sale, items, pricing_details });

  // اطبع عن طريق QZ Tray
  try {
    await printReceiptHtml(
      receiptHtml,
      printer_settings,
      () => localStorage.getItem("token"),
    );
  } catch (err) {
    console.error("Print failed:", err);
    // ملاحظة: الفاتورة اتحفظت بالفعل — ممكن تعرض زرار "إعادة طباعة" فقط
  }
}
```

---

## 6) شكل `printer_settings` الراجع من `POST /api/admin/pos/sales`

```json
{
  "printer_type": "USB",
  "printer_IP": null,
  "printer_port": null,
  "Printer_name": null
}
```
> لو مفيش كاشير/شيفت مفتوح أو الماكينة مش متسجل ليها طابعة، `printer_settings` ممكن يرجع `null` — ساعتها `getPrinterConfig` في الكود فوق هيروح تلقائيًا للطابعة الافتراضية (`qz.printers.getDefault()`).

---

## 7) مشاكل شائعة وحلولها

| المشكلة | السبب | الحل |
|---|---|---|
| `401 Unauthorized` على `/cert` أو `/sign` | التوكن مش متبعت | ضيف `Authorization: Bearer <token>` في الـ headers |
| `403 Forbidden` | المستخدم مش `admin` أو `superadmin` | تأكد من صلاحية اليوزر المسجل |
| `Unable to establish connection with QZ` | برنامج QZ Tray مش شغال على جهاز الكاشير | افتح QZ Tray وتأكد إن أيقونته ظاهرة جنب الساعة |
| بيظهر Popup تحذير (Untrusted website) | الـ `setSignatureAlgorithm("SHA512")` مش متضبطة أو الـ response اتعمله `res.json()` بدل `res.text()` | استخدم `res.text()` واضبط `SHA512` قبل `connect()` |
| `500 Certificate error` أو `Signature error` | `QZ_CERT` أو `QZ_PRIVATE_KEY` مش متضبطين في `.env` على السيرفر | راجع متغيرات البيئة على السيرفر وأعد تشغيل التطبيق |
| `Checkout` نجح لكن مطبعش | الطباعة مش متربطة بعد الـ response أو الـ `catch` بيبلع الخطأ | تأكد إنك بتنادي `printReceiptHtml` بعد نجاح `/api/admin/pos/sales` واطبع الخطأ في الـ console |

---

## 8) Checklist سريعة للفرونت

- [ ] برنامج QZ Tray متثبت وشغال على جهاز الكاشير.
- [ ] `npm install qz-tray` متضاف في المشروع.
- [ ] `setupQzSecurity` بتتنادى قبل `qz.websocket.connect()`.
- [ ] `setSignatureAlgorithm("SHA512")` مضبوطة.
- [ ] `/cert` و `/sign` بيتنادوا بـ `Authorization: Bearer <token>` وبيستعملوا `res.text()`.
- [ ] بعد نجاح `POST /api/admin/pos/sales`، بيتم تمرير `printer_settings` وبيانات الفاتورة إلى `printReceiptHtml`.
- [ ] لو الطباعة فشلت، الفاتورة تفضل محفوظة ويكون فيه زرار "إعادة الطباعة".
