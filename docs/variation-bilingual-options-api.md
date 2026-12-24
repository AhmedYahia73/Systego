# Variation & Bilingual Options API Documentation

**Base URL:** `https://api-sss.systego.net`

تم تحديث نظام الـ **Variation & Options** بحيث يدعم تخزين وعرض قيم الخيارات (`options` / `values`) باللغتين:
- `name`: الاسم بالإنجليزي (مطلوب)
- `ar_name`: الاسم بالعربي (مطلوب)

وجميع الـ Endpoints التي تعرض `options` / `values` في السيستم أصبحت تعيد اللغتين معاً، ومتوافقة مع الـ `languageMiddleware`.

---

## Headers (المشتركة لكل الـ Endpoints)

| Header | القيمة | مطلوب؟ | الشرح |
| :--- | :--- | :---: | :--- |
| `Authorization` | `Bearer <ADMIN_TOKEN>` | ✅ نعم | توكن الأدمن (`admin` أو `superadmin`) مع صلاحية `variation` |
| `Content-Type` | `application/json` | ✅ نعم (في `POST` / `PUT`) | نوع البيانات المرسلة |
| `x-lang` أو `x-language` | `ar` أو `en` | ❌ اختياري | لو لم يُرسل → ترجع اللغتان معاً (`name` و `ar_name`). لو أُرسل `ar` أو `en` → يتم تحويل الاستجابة تلقائياً للغة المطلوبة عبر `languageMiddleware` |

> **Form Data:** جميع Endpoints الـ Variation تستقبل **`application/json` (JSON Body) فقط** ولا تستخدم `multipart/form-data` (لا يوجد رفع ملفات).

---

## 1. Create Variation with Options

- **Method & URL:** `POST https://api-sss.systego.net/api/admin/variation`
- **Permission:** `variation` → `Add`
- **Path Params:** لا يوجد
- **Query Params:** لا يوجد
- **Form Data:** لا يوجد (`application/json`)

### Request Body (JSON)

```json
{
  "name": "Color",
  "ar_name": "اللون",
  "options": [
    {
      "name": "Red",
      "ar_name": "أحمر",
      "status": true
    },
    {
      "name": "Blue",
      "ar_name": "أزرق",
      "status": true
    }
  ]
}
```

### شرح الحقول (Body)

| الحقل | النوع | مطلوب؟ | الشرح |
| :--- | :--- | :---: | :--- |
| `name` | `string` | ✅ نعم | اسم الـ Attribute بالإنجليزي (فريد، من 1 إلى 200 حرف) |
| `ar_name` | `string` | ✅ نعم | اسم الـ Attribute بالعربي (من 1 إلى 200 حرف) |
| `options` | `array` | ❌ اختياري | قائمة القيم (`values`) التابعة للـ Attribute |
| `options[].name` | `string` | ✅ نعم | اسم القيمة بالإنجليزي (غير مكرر داخل نفس الـ Variation) |
| `options[].ar_name` | `string` | ✅ نعم | اسم القيمة بالعربي (غير مكرر داخل نفس الـ Variation) |
| `options[].status` | `boolean` | ❌ اختياري | حالة القيمة (الافتراضي `true`) |

### Response (`200 OK`)

```json
{
  "success": true,
  "data": {
    "variation": {
      "_id": "67c1a2b3c4d5e6f7a8b9c0d1",
      "name": "Color",
      "ar_name": "اللون",
      "createdAt": "2026-12-23T14:55:00.000Z",
      "updatedAt": "2026-12-23T14:55:00.000Z",
      "options": [
        {
          "_id": "67c1a2b3c4d5e6f7a8b9c0d2",
          "variationId": "67c1a2b3c4d5e6f7a8b9c0d1",
          "name": "Red",
          "ar_name": "أحمر",
          "status": true,
          "createdAt": "2026-12-23T14:55:00.000Z",
          "updatedAt": "2026-12-23T14:55:00.000Z"
        },
        {
          "_id": "67c1a2b3c4d5e6f7a8b9c0d3",
          "variationId": "67c1a2b3c4d5e6f7a8b9c0d1",
          "name": "Blue",
          "ar_name": "أزرق",
          "status": true,
          "createdAt": "2026-12-23T14:55:00.000Z",
          "updatedAt": "2026-12-23T14:55:00.000Z"
        }
      ]
    }
  }
}
```

### الشرح
- ينشئ Attribute جديد باللغتين (`name`, `ar_name`) مع جميع القيم (`options`) الخاصة به باللغتين.
- يمنع تكرار نفس اسم الـ Variation (`name`)، ويمنع تكرار نفس اسم القيمة بالإنجليزي أو بالعربي داخل نفس الـ Variation.

---

## 2. Get All Variations

- **Method & URL:** `GET https://api-sss.systego.net/api/admin/variation`
- **Permission:** `variation` → `View`
- **Path Params:** لا يوجد
- **Query Params (اختياري):** `?lang=ar` أو `?lang=en`
- **Body / Form Data:** لا يوجد

### Response (`200 OK`)

```json
{
  "success": true,
  "data": {
    "variations": [
      {
        "_id": "67c1a2b3c4d5e6f7a8b9c0d1",
        "name": "Color",
        "ar_name": "اللون",
        "createdAt": "2026-12-23T14:55:00.000Z",
        "updatedAt": "2026-12-23T14:55:00.000Z",
        "options": [
          {
            "_id": "67c1a2b3c4d5e6f7a8b9c0d2",
            "variationId": "67c1a2b3c4d5e6f7a8b9c0d1",
            "name": "Red",
            "ar_name": "أحمر",
            "status": true
          }
        ]
      }
    ]
  }
}
```

### الشرح
- يرجع كل الـ Variations ومع كل Variation مصفوفة `options` تحتوي على `name` و `ar_name` لكل قيمة.

---

## 3. Get Single Variation

- **Method & URL:** `GET https://api-sss.systego.net/api/admin/variation/:id`
- **Permission:** `variation` → `View`
- **Path Params:**
  - `id` (`string`, مطلوب): معرّف الـ Variation (`ObjectId`)
- **Query Params (اختياري):** `?lang=ar` أو `?lang=en`
- **Body / Form Data:** لا يوجد

### Response (`200 OK`)

```json
{
  "success": true,
  "data": {
    "variation": {
      "_id": "67c1a2b3c4d5e6f7a8b9c0d1",
      "name": "Color",
      "ar_name": "اللون",
      "options": [
        {
          "_id": "67c1a2b3c4d5e6f7a8b9c0d2",
          "variationId": "67c1a2b3c4d5e6f7a8b9c0d1",
          "name": "Red",
          "ar_name": "أحمر",
          "status": true
        }
      ]
    }
  }
}
```

### الشرح
- يجلب تفاصيل Variation محدد مع جميع الـ Options الخاصة به باللغتين.

---

## 4. Update Variation & Options

- **Method & URL:** `PUT https://api-sss.systego.net/api/admin/variation/:id`
- **Permission:** `variation` → `Edit`
- **Path Params:**
  - `id` (`string`, مطلوب): معرّف الـ Variation (`ObjectId`)
- **Query Params:** لا يوجد
- **Form Data:** لا يوجد (`application/json`)

### Request Body (JSON)

```json
{
  "name": "Color",
  "ar_name": "اللون",
  "options": [
    {
      "_id": "67c1a2b3c4d5e6f7a8b9c0d2",
      "name": "Dark Red",
      "ar_name": "أحمر غامق",
      "status": true
    },
    {
      "name": "Green",
      "ar_name": "أخضر",
      "status": true
    }
  ]
}
```

### شرح الحقول (Body)

| الحقل | النوع | مطلوب؟ | الشرح |
| :--- | :--- | :---: | :--- |
| `name` | `string` | ❌ اختياري | تعديل الاسم الإنجليزي للـ Variation |
| `ar_name` | `string` | ❌ اختياري | تعديل الاسم العربي للـ Variation |
| `options` | `array` | ❌ اختياري | القائمة المحدثة للـ Options |
| `options[]._id` | `string` | ❌ اختياري | لو موجود → تحديث الـ Option الموجود. لو غير موجود → إنشاء Option جديد |
| `options[].name` | `string` | ✅ نعم (داخل `options`) | اسم القيمة بالإنجليزي |
| `options[].ar_name` | `string` | ✅ نعم (داخل `options`) | اسم القيمة بالعربي |
| `options[].status` | `boolean` | ❌ اختياري | حالة القيمة (`true` / `false`) |

> **ملاحظة:** أي Option قديم تابع للـ Variation ولم يتم تضمين الـ `_id` الخاص به داخل `options` يتم حذفه تلقائياً.

### Response (`200 OK`)

```json
{
  "success": true,
  "data": {
    "message": "Variation and options updated successfully",
    "variation": {
      "_id": "67c1a2b3c4d5e6f7a8b9c0d1",
      "name": "Color",
      "ar_name": "اللون",
      "options": [
        {
          "_id": "67c1a2b3c4d5e6f7a8b9c0d2",
          "variationId": "67c1a2b3c4d5e6f7a8b9c0d1",
          "name": "Dark Red",
          "ar_name": "أحمر غامق",
          "status": true
        },
        {
          "_id": "67c1a2b3c4d5e6f7a8b9c0d9",
          "variationId": "67c1a2b3c4d5e6f7a8b9c0d1",
          "name": "Green",
          "ar_name": "أخضر",
          "status": true
        }
      ]
    }
  }
}
```

---

## 5. Delete Variation (with All Related Options)

- **Method & URL:** `DELETE https://api-sss.systego.net/api/admin/variation/:id`
- **Permission:** `variation` → `Delete`
- **Path Params:**
  - `id` (`string`, مطلوب): معرّف الـ Variation (`ObjectId`)
- **Body / Form Data:** لا يوجد

### Response (`200 OK`)

```json
{
  "success": true,
  "data": {
    "message": "Variation and all related options deleted successfully"
  }
}
```

---

## 6. Delete Single Option

- **Method & URL:** `DELETE https://api-sss.systego.net/api/admin/variation/option/:id`
- **Permission:** `variation` → `Delete` أو `Edit`
- **Path Params:**
  - `id` (`string`, مطلوب): معرّف الـ Option (`ObjectId`)
- **Body / Form Data:** لا يوجد

### Response (`200 OK`)

```json
{
  "success": true,
  "data": {
    "message": "Option deleted successfully"
  }
}
```

---

## باقي الـ Endpoints التي تعرض Option Values باللغتين

| Endpoint / Module | الحقول المعروضة باللغتين في الـ Response |
| :--- | :--- |
| **Admin Products** (`GET /api/admin/product`, `GET /api/admin/product/:id`, Search, `modelsforselect`) | كل Variation group يرجع `{ name, ar_name, options: [{ _id, name, ar_name }] }` |
| **Admin Purchases** (`/api/admin/purchase/...`) | نفس شكل `variations` مع `ar_name` للـ Variation والـ Option |
| **Admin Online Orders** (`/api/admin/online-orders`) | كل عنصر في `cartItems` يرجع `options`, `ar_options` و `product.fullName`, `product.ar_fullName` |
| **POS Online Orders** (`/api/admin/pos-online-orders`) | نفس شكل `options`, `ar_options` و `product.fullName`, `product.ar_fullName` |
| **POS Home** (`/api/admin/pos-home/...`) | يرجع `attributes` و `ar_attributes` لكل SKU، و `{ name, ar_name, options, ar_options }` في `variation_attributes`، و `{ variationName, variationName_ar, optionName, optionName_ar }` في مخزون الفروع |
| **Admin Stocktake** (`/api/admin/stocktake/:id`) | يرجع `productNameSnapshot` و `ar_productNameSnapshot` |
| **Public Products** (`/api/public/products`) | كل Option يرجع `{ option_name, ar_option_name, price }` |
| **User Cart** (`/api/user/cart`) | يرجع `label`, `ar_label` وكل عنصر في `options` يرجع `{ variation, ar_variation, value, ar_value }` |
| **Excel Product Import** | يطابق أسماء الـ Options بالإنجليزي والعربي تلقائياً (`name` و `ar_name`) |

---

## Error Responses

```json
{
  "success": false,
  "error": {
    "code": 400,
    "message": "Option Arabic name is required",
    "details": [
      "Option Arabic name is required"
    ]
  }
}
```

| Status Code | السبب |
| :---: | :--- |
| `400` | نقص `name` أو `ar_name` للـ Variation أو لأي Option، أو تكرار اسم Option (إنجليزي أو عربي) داخل نفس الـ Variation، أو تكرار اسم الـ Variation |
| `401` | التوكن غير موجود أو غير صالح |
| `403` | المستخدم لا يملك صلاحية `variation` المطلوبة |
| `404` | الـ Variation أو الـ Option غير موجود |
