# Product Excel Import API — رفع المنتجات من ملف Excel

واجهات الأدمن لتنزيل تمبلت Excel ورفع المنتجات (البسيطة أو ذات المتغيرات Variations) دفعة واحدة بدون كتابة أي IDs، حيث يتم البحث بالاسم (عربي أو إنجليزي) بطريقة `LIKE "%...%"`.

- **Base URL:** `/api/admin/product`
- **المصادقة (Auth):** `Authorization: Bearer {ADMIN_JWT_TOKEN}`
- **الصلاحيات:**
  - تنزيل التمبلت: `product` -> `View`
  - فحص / رفع الملف: `product` -> `Add`

---

## 1) تنزيل تمبلت Excel (مع الـ Lookups الحية من الداتابيز)

```http
GET /api/admin/product/import/template
Authorization: Bearer {ADMIN_JWT_TOKEN}
```

### الشرح
يقوم بتوليد وإرجاع ملف `.xlsx` جاهز يحتوي على 4 شيتات:
1. **`Instructions`**: تعليمات الاستخدام بالعربي والإنجليزي وقواعد الأعمدة.
2. **`Products`**: الأعمدة الإجبارية باللون البرتقالي والأعمدة الاختيارية بالأزرق الداكن + Dropdowns للخيارات.
3. **`Variations`**: لإضافة متغيرات/أسعار متعددة للمنتج (اختياري).
4. **`Lookups`** *(مخفي)*: مملوء تلقائياً بأسماء الـ Categories، Brands، Units، Taxes، Discounts، Warehouses، و Variation Options الموجودة في النظام.

### Params
لا يوجد Params.

### Response `200`
- **Headers:**
  - `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`
  - `Content-Disposition: attachment; filename="systego-products-import-template.xlsx"`
- **Body:** Binary `.xlsx` file.

---

## 2) فحص أو رفع المنتجات من ملف Excel

```http
POST /api/admin/product/import
Authorization: Bearer {ADMIN_JWT_TOKEN}
Content-Type: multipart/form-data
```

> **مهم:** استقبال البيانات هنا عبر **`multipart/form-data` (FormData)** وليس JSON Body.

### Form Data (`multipart/form-data`)

| الحقل | النوع | مطلوب | الافتراضي | الوصف |
|---|---|---|---|---|
| `file` | `File` (`.xlsx` / `.xls`) | ✅ | - | ملف الإكسل (الحد الأقصى `5 MB` و `500` صف في كل شيت). |
| `mode` | `string` | ❌ | `commit` | `validate` لفحص الملف فقط بدون حفظ، أو `commit` للحفظ الفعلي في الداتابيز. |
| `skipExisting` | `string` (`"true"` / `"false"`) | ❌ | `"true"` | تخطي المنتجات الموجودة مسبقاً (بنفس `name` أو `code`) وإضافتها في `skipped` بدلاً من تكرارها. |

### Query Params (اختياري — بديل أو مكمّل للـ Form Data)

| Parameter | القيم المتاحة | الافتراضي | الوصف |
|---|---|---|---|
| `mode` | `validate` \| `commit` | `commit` | نفس `mode` في الـ FormData (لو أُرسل في Query أو FormData يعمل بنفس الشكل). |
| `dryRun` | `true` \| `false` | `false` | إذا كانت `true` تعمل مثل `mode=validate`. |
| `skipExisting` | `true` \| `false` | `true` | تخطي المنتجات الموجودة مسبقاً. |

### الشرح
1. **الخطوة الأولى الموصى بها (`mode=validate`):** يرفع الفرونت إند الملف بـ `mode = "validate"` لفحص كل الصفوف (الأعمدة الإجبارية، صحة الأرقام والروابط، مطابقة الأسماء بطريقة `LIKE "%name%"` مع تجاهل حالة الأحرف والتشكيل والهمزات، وفحص التكرار) بدون أي كتابة في قاعدة البيانات.
2. **الخطوة الثانية (`mode=commit`):** بعد التأكد من أن `valid: true`، يرفع الملف مرة أخرى بـ `mode = "commit"` (أو بدون `mode`) ليتم إنشاء المنتجات وتحديث عدد المنتجات في الأقسام (`Category.product_quantity`) وإنشاء `ProductPrice` / `ProductPriceOption` للـ Variations و `Product_Warehouse` إذا تم تحديد مخزن.
3. **حماية All-or-Nothing:** إذا وُجد خطأ واحد في أي صف أثناء `commit`، يتم إرجاع `400` ولا يتم حفظ أي منتج نهائياً.

---

### مثال إرسال من الـ Frontend (JavaScript / FormData)

```js
const formData = new FormData();
formData.append("file", excelFile);
formData.append("mode", "validate"); // ثم "commit" بعد نجاح الفحص
formData.append("skipExisting", "true");

const res = await fetch("https://bcknd.systego.net/api/admin/product/import", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${token}`,
    // لا تضف Content-Type يدوياً؛ المتصفح يضيفه مع boundary تلقائياً
  },
  body: formData,
});
```

---

### Responses

#### A) نجاح الفحص (`mode=validate`) — Status `200`

```json
{
  "success": true,
  "data": {
    "message": "Validation passed. Ready to import.",
    "mode": "validate",
    "valid": true,
    "total_products": 3,
    "total_variations": 2,
    "created_count": 0,
    "skipped_count": 1,
    "error_count": 0,
    "created": [],
    "skipped": [
      {
        "sheet": "Products",
        "row": 2,
        "product": "iPhone 15",
        "reason": "Product \"iPhone 15\" already exists"
      }
    ],
    "errors": []
  }
}
```

#### B) وجود أخطاء في الفحص (`mode=validate`) — Status `200`

```json
{
  "success": true,
  "data": {
    "message": "Validation finished with errors.",
    "mode": "validate",
    "valid": false,
    "total_products": 2,
    "total_variations": 0,
    "created_count": 0,
    "skipped_count": 0,
    "error_count": 2,
    "created": [],
    "skipped": [],
    "errors": [
      {
        "sheet": "Products",
        "row": 2,
        "field": "category",
        "product": "Samsung TV",
        "message": "Category \"تلفزيونات\" not found"
      },
      {
        "sheet": "Products",
        "row": 3,
        "field": "brand",
        "product": "Nike Shoes",
        "message": "Brand \"Ni\" is ambiguous (LIKE \"%Ni%\" matched: Nike, Nikon). Please be more specific."
      }
    ]
  }
}
```

#### C) نجاح الإضافة (`mode=commit`) — Status `200`

```json
{
  "success": true,
  "data": {
    "message": "Import completed successfully",
    "mode": "commit",
    "valid": true,
    "total_products": 3,
    "total_variations": 2,
    "created_count": 2,
    "skipped_count": 1,
    "error_count": 0,
    "created": [
      {
        "name": "Wireless Mouse",
        "ar_name": "ماوس لاسلكي",
        "code": "WM-1001",
        "variations": 0
      },
      {
        "name": "Cotton T-Shirt",
        "ar_name": "تيشيرت قطن",
        "variations": 2
      }
    ],
    "skipped": [
      {
        "sheet": "Products",
        "row": 2,
        "product": "iPhone 15",
        "reason": "Product \"iPhone 15\" already exists"
      }
    ],
    "errors": []
  }
}
```

#### D) فشل الإضافة بسبب أخطاء في الملف (`mode=commit`) — Status `400`

```json
{
  "success": false,
  "message": "Import validation failed. No products were saved.",
  "data": {
    "mode": "commit",
    "valid": false,
    "total_products": 2,
    "total_variations": 0,
    "created_count": 0,
    "skipped_count": 0,
    "error_count": 1,
    "created": [],
    "skipped": [],
    "errors": [
      {
        "sheet": "Products",
        "row": 2,
        "field": "price",
        "product": "Wireless Mouse",
        "message": "Price is required when product has no variations"
      }
    ]
  }
}
```

#### E) أخطاء شائعة أخرى — Status `400` / `500`
- `400`: `"Excel file is required"` (لم يتم إرسال حقل `file` في `FormData`).
- `500` / Multer Error: `"Only Excel files allowed"` أو تجاوز حجم `5 MB`.
