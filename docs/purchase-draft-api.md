# Purchase Draft API Documentation

توثيق كامل لـ APIs حفظ وإدارة مسودات المشتريات (**Purchase Drafts**) في لوحة تحكم الأدمن.

- **Base URL:** `https://bcknd.systego.net/api/admin/purchase`
- **Authentication:** جميع الـ Endpoints تتطلب تسجيل الدخول كأدمن (`Bearer Token`) مع الصلاحيات المحددة لكل عملية.
- **Content-Type:** `application/json` *(لا تستخدم `multipart/form-data`؛ يتم إرسال `receipt_img` كـ Base64 Data URI أو رابط نصي، تماماً مثل `POST /api/admin/purchase`).*

---

## نظرة عامة على الـ Endpoints

| Method | Endpoint | الصلاحية المطلوبة | الوصف |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/admin/purchase/draft` | `purchase: Add` | حفظ عملية شراء جديدة كمسودة (Draft) |
| `GET` | `/api/admin/purchase/draft/:admin_id` | `purchase: View` | جلب جميع مسودات الأدمن بواسطة `admin_id` |
| `PUT` | `/api/admin/purchase/draft/:id` | `purchase: Edit` | تعديل مسودة موجودة |
| `DELETE` | `/api/admin/purchase/draft/:id` | `purchase: Delete` | حذف مسودة موجودة |

> [!NOTE]
> حفظ أو تعديل أو حذف المسودة **لا يؤثر نهائياً** على المخزون (`Warehouse` / `Product` / `Material`) ولا يخصم أي مبالغ من الحسابات البنكية (`BankAccount`) ولا ينشئ فواتير أو أقساط فعلية.

---

## 1. Create Purchase Draft (حفظ مسودة جديدة)

يحفظ نفس بيانات `POST /api/admin/purchase` كمسودة مرتبطة بـ `admin_id` الخاص بالمستخدم المسجل حالياً (يُستخرج تلقائياً من الـ Token). جميع الحقول **اختيارية (مرنة)** لتسهيل حفظ المسودات غير المكتملة.

- **URL:** `POST https://bcknd.systego.net/api/admin/purchase/draft`

### Headers
```http
Authorization: Bearer <ADMIN_JWT_TOKEN>
Content-Type: application/json
```

### Params
لا يوجد Path أو Query Params.

### Body (`application/json`)

| الحقل | النوع | إلزامي؟ | الوصف |
| :--- | :--- | :--- | :--- |
| `date` | `string` (ISO Date) | لا | تاريخ الفاتورة |
| `warehouse_id` | `string` (ObjectId) | لا | معرف المخزن (يتم التحقق من وجوده إذا أُرسل) |
| `supplier_id` | `string \| null` | لا | معرف المورد |
| `tax_id` | `string` (ObjectId) | لا | معرف الضريبة (يتم التحقق من وجودها إذا أُرسلت) |
| `receipt_img` | `string` | لا | صورة الإيصال (Base64 `data:image/...` أو رابط) |
| `payment_status` | `"partial" \| "full" \| "later"` | لا | حالة الدفع |
| `exchange_rate` | `number` | لا | سعر الصرف (الافتراضي `1`) |
| `total` | `number` | لا | الإجمالي قبل الخصم والشحن (الافتراضي `0`) |
| `discount` | `number` | لا | قيمة الخصم (الافتراضي `0`) |
| `shipping_cost` | `number` | لا | تكلفة الشحن (الافتراضي `0`) |
| `grand_total` | `number` | لا | الإجمالي النهائي (الافتراضي `0`) |
| `note` | `string` | لا | ملاحظات |
| `quantity` | `string` | لا | إجمالي الكمية (نصي كما في الـ Purchase) |
| `purchase_items` | `Array<Object>` | لا | قائمة المنتجات (كل حقل بداخلها اختياري) |
| `purchase_materials` | `Array<Object>` | لا | قائمة المواد الخام |
| `financials` | `Array<Object>` | لا | بيانات الدفع الفوري `[{ financial_id, payment_amount }]` |
| `purchase_due_payment` | `Array<Object>` | لا | الدفعات الآجلة `[{ date, amount }]` |
| `installments` | `Array<Object>` | لا | الأقساط `[{ date, amount }]` |

#### مثال Request Body
```json
{
  "date": "2026-12-16",
  "warehouse_id": "6750a1b2c3d4e5f678901234",
  "supplier_id": "6750a1b2c3d4e5f678905678",
  "tax_id": "6750a1b2c3d4e5f678909999",
  "payment_status": "partial",
  "exchange_rate": 1,
  "total": 1000,
  "discount": 50,
  "shipping_cost": 30,
  "grand_total": 980,
  "note": "مسودة فاتورة شراء",
  "receipt_img": "data:image/png;base64,iVBORw0KGgo...",
  "purchase_items": [
    {
      "product_id": "6750a1b2c3d4e5f678901111",
      "quantity": 10,
      "unit_cost": 100,
      "discount": 0,
      "tax": 0,
      "subtotal": 1000
    }
  ],
  "purchase_materials": [],
  "financials": [
    {
      "financial_id": "6750a1b2c3d4e5f678902222",
      "payment_amount": 500
    }
  ],
  "purchase_due_payment": [
    {
      "date": "2027-01-15",
      "amount": 480
    }
  ],
  "installments": []
}
```

### Response (`200 OK`)
```json
{
  "success": true,
  "data": {
    "message": "Purchase draft saved successfully",
    "draft": {
      "_id": "675f1234abcd5678ef901234",
      "admin_id": {
        "_id": "674000000000000000000001",
        "username": "admin1",
        "email": "admin@systego.net",
        "phone": "01000000000",
        "role": "admin"
      },
      "date": "2026-12-16T00:00:00.000Z",
      "warehouse_id": { "_id": "6750a1b2c3d4e5f678901234", "name": "Main Warehouse" },
      "supplier_id": { "_id": "6750a1b2c3d4e5f678905678", "name": "Supplier A" },
      "tax_id": { "_id": "6750a1b2c3d4e5f678909999", "name": "VAT 14%" },
      "receipt_img": "https://bcknd.systego.net/uploads/Purchases/1734350000000.png",
      "payment_status": "partial",
      "exchange_rate": 1,
      "total": 1000,
      "discount": 50,
      "shipping_cost": 30,
      "grand_total": 980,
      "note": "مسودة فاتورة شراء",
      "purchase_items": [
        {
          "product_id": "6750a1b2c3d4e5f678901111",
          "quantity": 10,
          "unit_cost": 100,
          "discount": 0,
          "tax": 0,
          "subtotal": 1000
        }
      ],
      "purchase_materials": [],
      "financials": [
        {
          "financial_id": "6750a1b2c3d4e5f678902222",
          "payment_amount": 500
        }
      ],
      "purchase_due_payment": [
        {
          "date": "2027-01-15",
          "amount": 480
        }
      ],
      "installments": [],
      "createdAt": "2026-12-16T12:00:00.000Z",
      "updatedAt": "2026-12-16T12:00:00.000Z"
    }
  }
}
```

---

## 2. Get Purchase Drafts by Admin ID (جلب مسودات الأدمن)

يجلب جميع المسودات الخاصة بأدمن معين مرتبة من الأحدث إلى الأقدم (`createdAt: -1`).

- **URL:** `GET https://bcknd.systego.net/api/admin/purchase/draft/:admin_id`

### Headers
```http
Authorization: Bearer <ADMIN_JWT_TOKEN>
```

### Path Params

| المعامل | النوع | إلزامي؟ | الوصف |
| :--- | :--- | :--- | :--- |
| `admin_id` | `string` (ObjectId) | نعم | معرف الأدمن المراد جلب مسوداته |

### Body
لا يوجد Request Body.

### Response (`200 OK`)
```json
{
  "success": true,
  "data": {
    "drafts": [
      {
        "_id": "675f1234abcd5678ef901234",
        "admin_id": {
          "_id": "674000000000000000000001",
          "username": "admin1",
          "email": "admin@systego.net",
          "phone": "01000000000",
          "role": "admin"
        },
        "warehouse_id": { "_id": "6750a1b2c3d4e5f678901234", "name": "Main Warehouse" },
        "supplier_id": null,
        "payment_status": "partial",
        "exchange_rate": 1,
        "total": 1000,
        "discount": 50,
        "shipping_cost": 30,
        "grand_total": 980,
        "purchase_items": [],
        "purchase_materials": [],
        "financials": [],
        "purchase_due_payment": [],
        "installments": [],
        "createdAt": "2026-12-16T12:00:00.000Z",
        "updatedAt": "2026-12-16T12:00:00.000Z"
      }
    ]
  }
}
```

### أخطاء محتملة
- `400 Bad Request`: إذا كان `admin_id` ليس ObjectId صالحاً (`"Invalid admin_id"`).

---

## 3. Update Purchase Draft (تعديل مسودة)

يحدث الحقول المرسلة فقط في مسودة قائمة.

- **URL:** `PUT https://bcknd.systego.net/api/admin/purchase/draft/:id`

### Headers
```http
Authorization: Bearer <ADMIN_JWT_TOKEN>
Content-Type: application/json
```

### Path Params

| المعامل | النوع | إلزامي؟ | الوصف |
| :--- | :--- | :--- | :--- |
| `id` | `string` (ObjectId) | نعم | معرف المسودة (`_id`) |

### Body (`application/json`)
نفس حقول `POST /api/admin/purchase/draft` (اختيارية بالكامل).

### Response (`200 OK`)
```json
{
  "success": true,
  "data": {
    "message": "Purchase draft updated successfully",
    "draft": {
      "_id": "675f1234abcd5678ef901234",
      "note": "تم التحديث",
      "grand_total": 1200
    }
  }
}
```

### أخطاء محتملة
- `400 Bad Request`: `"Invalid draft id"` أو `"Warehouse not found"` أو `"Tax not found"`.
- `404 Not Found`: `"Purchase draft not found"`.

---

## 4. Delete Purchase Draft (حذف مسودة)

يحذف مسودة من قاعدة البيانات (مثلاً بعد تحويلها وإرسالها كـ Purchase فعلي عبر `POST /api/admin/purchase`).

- **URL:** `DELETE https://bcknd.systego.net/api/admin/purchase/draft/:id`

### Headers
```http
Authorization: Bearer <ADMIN_JWT_TOKEN>
```

### Path Params

| المعامل | النوع | إلزامي؟ | الوصف |
| :--- | :--- | :--- | :--- |
| `id` | `string` (ObjectId) | نعم | معرف المسودة (`_id`) |

### Body
لا يوجد Request Body.

### Response (`200 OK`)
```json
{
  "success": true,
  "data": {
    "message": "Purchase draft deleted successfully"
  }
}
```

### أخطاء محتملة
- `400 Bad Request`: `"Invalid draft id"`.
- `404 Not Found`: `"Purchase draft not found"`.
