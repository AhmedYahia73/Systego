# Store Lite Catalog APIs (Without Auth)

مجموعة APIs خفيفة (Lite) بدون تسجيل دخول لعرض التصنيفات (Categories)، منتجات تصنيف معين، وتفاصيل منتج واحد بأقل بيانات مطلوبة، مع تطبيق نفس حسابات الأسعار والضرائب والخصومات والمخزون الأونلاين المستخدمة في المتجر.

- **Base Prefix**: `/api/store`
- **Authentication**: غير مطلوب (Public / No Auth)
- **تحديد اللغة (`languageMiddleware`)**:
  - يدعم Query Params: `?lang=en` أو `?lang=ar` (أو `language` / `locale`)
  - أو Headers: `x-lang` أو `x-language` بقيمة `en` أو `ar`
  - عند تمرير `lang=en`: يرجع حقل `name` بالإنجليزية ويتم حذف `ar_name`.
  - عند تمرير `lang=ar`: يتم استبدال قيمة `name` بقيمة `ar_name` ويتم حذف `ar_name`.
  - عند عدم تمرير لغة: يرجع الحقلان `name` و `ar_name` معًا.

---

## 1. Get Lite Categories

إرجاع قائمة التصنيفات الأونلاين (`Is_Online: true` وغير المحذوفة) بالحقول الأساسية فقط.

- **Method**: `GET`
- **Endpoint**: `/api/store/category/lite`
- **Auth**: None

### Parameters

| النوع | الاسم | مطلوب؟ | الوصف |
| --- | --- | --- | --- |
| Query | `lang` | اختياري | `en` أو `ar` لتحديد لغة `name` |
| Header | `x-lang` | اختياري | بديل عن `lang` (`en` أو `ar`) |

### Request Body

لا يوجد (`GET` request).

### Response (`200 OK`)

عند طلب `?lang=ar` (أو `?lang=en`):

```json
{
  "success": true,
  "data": {
    "message": "Categories retrieved successfully",
    "data": [
      {
        "_id": "674f1c2a9b1e2d3f4a5b6c7d",
        "name": "إلكترونيات",
        "image": "https://example.com/uploads/categories/electronics.png"
      }
    ]
  }
}
```

> ملاحظة: إذا لم يتم إرسال `lang`، سيحتوي كل عنصر على `name` و `ar_name` معًا.

### الشرح
- يجلب التصنيفات التي `Is_Online: true` و `isDeleted != true`.
- يحدد الحقول `_id`, `name`, `ar_name`, `image` فقط دون أي بيانات إضافية.

---

## 2. Get Lite Products By Category

إرجاع المنتجات التابعة لتصنيف محدد (`category_id = :id`) بنفس حسابات `getAllProducts` (الأسعار، الضرائب، الخصومات الأونلاين، والمخزون في المستودعات الأونلاين) مع إرجاع الحقول المطلوبة فقط.

- **Method**: `GET`
- **Endpoint**: `/api/store/product/lite/category/:id`
- **Auth**: None

### Parameters

| النوع | الاسم | مطلوب؟ | الوصف |
| --- | --- | --- | --- |
| Path | `id` | نعم | معرف التصنيف (`Category ObjectId`) |
| Query | `lang` | اختياري | `en` أو `ar` لتحديد لغة `name` |
| Header | `x-lang` | اختياري | بديل عن `lang` (`en` أو `ar`) |

### Request Body

لا يوجد (`GET` request).

### Response (`200 OK`)

عند طلب `?lang=en`:

```json
{
  "success": true,
  "data": {
    "message": "Products retrieved successfully",
    "data": [
      {
        "_id": "6750a1b2c3d4e5f6a7b8c9d0",
        "name": "Wireless Headphones",
        "price": 1000,
        "main_price": 1000,
        "image": "https://example.com/uploads/products/headphones.png",
        "discount": 100,
        "tax": 126,
        "final_price": 1026,
        "quantity": 25,
        "show_quantity": true
      }
    ]
  }
}
```

### Error Responses

- `404 Not Found`:
  - إذا كان `:id` غير صالح (`Category ID is invalid`).
  - إذا كان التصنيف غير موجود أو غير متاح أونلاين أو محذوف (`Category not found or not online`).

```json
{
  "success": false,
  "error": {
    "code": 404,
    "message": "Category not found or not online"
  }
}
```

### الشرح
- يتحقق أولاً من صحة `id` ومن أن التصنيف موجود ومفعّل أونلاين (`Is_Online: true`).
- يجمع معرفات المستودعات الأونلاين (`WarehouseModel` حيث `Is_Online: true`).
- يستخدم نفس `buildProductAggregationPipeline` و `formatStoreProduct` لحساب:
  - `quantity`: مجموع المخزون في المستودعات الأونلاين فقط.
  - `discount`, `tax`, `final_price`: عبر `calculateProductPricing` (مع تطبيق خصومات `E-commerce` الفعالة).
- يفلتر النتيجة لإرجاع الحقول المحددة فقط بدون أي بيانات إضافية.

---

## 3. Get Lite Single Product By ID

إرجاع بيانات منتج واحد (`id = :id`) بنفس حسابات `getProductById` مع `gallery_product` و `variations` فقط بالإضافة إلى الحقول الأساسية.

- **Method**: `GET`
- **Endpoint**: `/api/store/product/lite/:id`
- **Auth**: None

### Parameters

| النوع | الاسم | مطلوب؟ | الوصف |
| --- | --- | --- | --- |
| Path | `id` | نعم | معرف المنتج (`Product ObjectId`) |
| Query | `lang` | اختياري | `en` أو `ar` لتحديد لغة `name` (في المنتج والـ `variations`) |
| Header | `x-lang` | اختياري | بديل عن `lang` (`en` أو `ar`) |

### Request Body

لا يوجد (`GET` request).

### Response (`200 OK`)

عند طلب `?lang=en`:

```json
{
  "success": true,
  "data": {
    "message": "Product retrieved successfully",
    "data": {
      "_id": "6750a1b2c3d4e5f6a7b8c9d0",
      "name": "Wireless Headphones",
      "price": 1000,
      "main_price": 1000,
      "image": "https://example.com/uploads/products/headphones.png",
      "discount": 100,
      "tax": 126,
      "final_price": 1026,
      "quantity": 25,
      "show_quantity": true,
      "gallery_product": [
        "https://example.com/uploads/products/gallery-1.png",
        "https://example.com/uploads/products/gallery-2.png"
      ],
      "variations": [
        {
          "_id": "6750a1b2c3d4e5f6a7b8c9d1",
          "name": "Color",
          "options": [
            {
              "_id": "6750a1b2c3d4e5f6a7b8c9d2",
              "name": "Black",
              "price": 1000,
              "quantity": 15,
              "tax": 126,
              "discount": 100,
              "final_price": 1026
            }
          ]
        }
      ]
    }
  }
}
```

### Error Responses

- `404 Not Found`:
  - إذا كان `:id` غير صالح (`Product ID is invalid`).
  - إذا كان المنتج غير موجود أو غير متاح أونلاين (`Product not found`).

```json
{
  "success": false,
  "error": {
    "code": 404,
    "message": "Product not found"
  }
}
```

### الشرح
- يتحقق من صحة `id` ثم ينفذ نفس `buildProductAggregationPipeline` و `formatStoreProduct` الخاصة بـ `getProductById`.
- يحسب أسعار وكميات كل خيار داخل `variations` بنفس منطق `formatStoreProduct`.
- يقتصر الرد على الحقول المحددة فقط: `_id`, `name`, `price`, `main_price`, `image`, `discount`, `tax`, `final_price`, `quantity`, `show_quantity`, `gallery_product`, `variations`.
