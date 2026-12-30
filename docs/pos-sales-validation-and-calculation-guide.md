# دليل الفرونت إند: Validations وطريقة الحساب في `POST /api/admin/pos/sales`

هذا الملف يوثّق **كل** شروط التحقق (validations) ومعادلات الحساب الموجودة حاليًا في الباك إند داخل `createSale` (`src/controller/admin/POS/saleController.ts`) و`calculateLineItemPricing` (`src/utils/producthelper.ts`) حتى يطابق الفرونت الحساب بالقرش (cent) ويتفادى أخطاء الـ Checkout.

---

## 1) الـ Endpoint والـ Headers المطلوبة

```http
POST https://bcknd.systego.net/api/admin/pos/sales
Authorization: Bearer <JWT_TOKEN>
Content-Type: application/json
warehouse-id: <warehouseId>   # اختياري لو مش موجود في التوكن أو الـ body
x-timezone: Africa/Cairo      # اختياري لحساب رقم الفاتورة اليومي
```

---

## 2) الـ Validations الأساسية (قبل الحساب)

| الشرط | الحالة التي تسبب Error | رسالة الخطأ (400/404) |
|---|---|---|
| المستخدم في التوكن | مفيش `req.user.id` | `Unauthorized: user not found in token` |
| المخزن (`warehouse_id`) | مش موجود في التوكن ولا في `body.warehouse_id` / `body.warehouseId` ولا هيدر `warehouse-id` | `Warehouse is not assigned to this user` |
| وجود المخزن | `warehouse_id` غير موجود في DB | `Warehouse not found` |
| **شيفت كاشير مفتوح** | مفيش `CashierShift` بحالة `status: "open"` للمستخدم الحالي | `You must open a cashier shift before creating a sale` |
| وجود عناصر | `products` و `bundles` الاتنين فاضيين | `At least one product or bundle is required` |

---

## 3) نوع البيع وقواعد التعارض (`order_pending` / `Due` / `payment_type`)

- `isPending`: `Number(order_pending) === 0 ? 0 : 1` (لو مش مبعوتة → `0` يعني فاتورة مكتملة).
- `isDue`: تبقى `true` لو `Due`/`due`/`is_due`/`is_Due` تساوي `1` أو `true` أو `"true"` أو `"due"` أو `payment_type === "due"`.
- `isInstallment`: تبقى `true` لو `payment_type` هي `"installment"`/`"installments"`، أو `is_installment`/`is_installments`/`isInstallment`/`isInstallments` تساوي `1`/`true`، أو اتبعت أوبجيكت `installment` فيه `months`/`installments_count`/`down_payment`.

| الشرط | رسالة الخطأ |
|---|---|
| `isDue` ومفيش `customer_id` صالح | `Customer is required for due sales` |
| `isInstallment` ومفيش `customer_id` صالح | `Customer is required for installment sales` |
| `isInstallment` و `months < 1` | `Installment months must be a positive integer ...` |
| `isPending && isDue` | `A sale cannot be both pending (order_pending=1) and due (Due=1) at the same time` |
| `isInstallment && isDue` | `A sale cannot be both installment (payment_type=installment) and due (Due=1)` |
| `isInstallment && isPending` | `Installment sales must be completed (order_pending=0)` |

---

## 4) الخصم اليدوي (`free_discount`)

لو `Number(free_discount) > 0`:
- **إجباري** إرسال `password` (باسورد المستخدم الحالي نفسه).
- لو مفيش `password` → `Password is required to apply a free discount`.
- لو الباسورد غلط → `Invalid password — free discount is not allowed`.
- **الحد الأقصى للخصم اليدوي:** الباك إند بيعمله clamp تلقائي على:
  ```ts
  maxFreeDiscount = Math.max(0, roundCurrency(subtotal - discountAmount - couponAmount));
  appliedFreeDiscount = roundCurrency(Math.min(Math.max(0, Number(free_discount) || 0), maxFreeDiscount));
  ```

---

## 5) التحقق من العميل والكوبون والضريبة والخصم وبطاقة الهدية ورسوم الخدمة

| الحقل | الشروط المطلوبة في الباك إند |
|---|---|
| `customer_id` | لو اتبعت لازم يكون موجود في DB وإلا `Customer not found`. |
| `coupon_code` | لازم يكون موجود، `available > 0`، غير منتهي (`expired_date >= now`)، و `subtotal >= minimum_amount_for_use` (لو موجود). |
| `order_tax` | ObjectId صالح، موجود في DB، و `status === true`. |
| `order_discount` | ObjectId صالح، موجود في DB، و `status === true`. |
| `gift_card_id` | ObjectId صالح، موجود في DB، `status === true`، وغير منتهي (`expired_date >= now`). |
| `gift_card_amount` | لو `> 0`: لازم يكون معاه `gift_card_id` صالح، و `gift_card_amount <= giftCard.amount`. |
| `service_fee_ids` | مصفوفة ObjectIds صالحة، وكل رسم لازم يكون `status: true` و `module: "pos"` و `warehouseId` إما مطابق للمخزن أو `null`. |

---

## 6) طريقة الحساب بالظبط (نفس منطق الباك إند)

### دالة التقريب (تُستخدم في كل خطوة)
```ts
const roundCurrency = (value: number) => Math.round(value * 100) / 100;
const toCents = (value: number) => Math.round(Number(value) * 100);
```

### أولًا: سعر القطعة الأساسي (مع دعم الجملة Wholesale)
- لو فيه `product_price_id`: السعر الأساسي `originalPrice = priceDoc.price`.
- لو مفيش `product_price_id`: السعر الأساسي `originalPrice = productDoc.price`.
- **تطبيق سعر الجملة:** لو المنتج ليه `whole_price > 0` و `start_quantaty > 0` و **`qty >= start_quantaty`**:
  ```ts
  const discountRatio = productDoc.whole_price / (productDoc.price || 1);
  basePrice = Math.round(originalPrice * discountRatio * 100) / 100;
  ```
- لو `basePrice === 0`، الباك إند بيستخدم `Number(p.price) || 0`.

### ثانيًا: ضريبة وخصم السطر (Line Item)
- **الضريبة (`tax`):** بتتاخد من `item.tax` لو اتبعتت، وإلا تلقائيًا من ضريبة المنتج (`product.taxesId`) لو `status === true`، وإلا `0`.
- **الخصم (`discount`):** في الـ POS الخصم **لا يُطبَّق تلقائيًا من المنتج** — بيتطبّق فقط لو الكاشير بعته في الـ request (`item.discount` و `item.discount_type`).
- **قاعدة مهمة للـ Variation (`hasVariations = !!product_price_id`):**
  - الضريبة أو الخصم من نوع **`fixed`** بيتحط **`0`** لو العنصر ليه Variation (`product_price_id`).
- **قاعدة النسبة المئوية (في `calculateLineItemPricing`):**
  ```ts
  // ⚠️ لاحظ: > 1 بيتقسم على 100 (يعني 14 = 14% و 0.14 = 14%، لكن 1 = 100%)
  const rate = amount > 1 ? amount / 100 : amount;
  ```
- **المعادلات:**
  ```ts
  // 1) ضريبة الوحدة (على السعر الأساسي)
  let unitTax = 0;
  if (taxRate > 0) {
    if (taxType === "percentage") {
      unitTax = basePrice * (taxRate > 1 ? taxRate / 100 : taxRate);
    } else if (!hasVariations) {
      unitTax = taxRate;
    }
  }
  unitTax = roundCurrency(unitTax);

  // 2) السعر بعد الضريبة
  const priceAfterTax = roundCurrency(basePrice + unitTax);

  // 3) خصم الوحدة (على السعر بعد الضريبة، مش قبله!)
  let unitDiscount = 0;
  if (discountRate > 0) {
    if (discountType === "percentage") {
      unitDiscount = priceAfterTax * (discountRate > 1 ? discountRate / 100 : discountRate);
    } else if (!hasVariations) {
      unitDiscount = Math.min(priceAfterTax, discountRate);
    }
  }
  unitDiscount = roundCurrency(unitDiscount);

  // 4) سعر الوحدة النهائي وإجمالي السطر
  const finalPrice = roundCurrency(Math.max(0, basePrice + unitTax - unitDiscount));
  const lineSubtotal = roundCurrency(finalPrice * qty);
  ```

### ثالثًا: الباندل (`bundles`)
- السعر الأساسي هو `bundleDoc.price`.
- بيمشي على نفس `calculateLineItemPricing` لكن `hasVariations = false` (فالضريبة والخصم الـ `fixed` بيتطبقوا عادي).
- `bundleSubtotal = roundCurrency(finalBundlePrice * qty)`.

### رابعًا: الـ `subtotal` (مع مراعاة الهدايا)
- العناصر اللي فيها **`isGift: true`** **لا تُجمع** في `productsTotal` ولا `bundlesTotal` (ولا في `lineTaxTotal`)، لكن كميتها بتتخصم من المخزن.
```ts
const subtotal = productsTotal + bundlesTotal;
```

### خامسًا: الإضافات والخصومات على مستوى الطلب (Order Level)

1. **رسوم الخدمة (`serviceFeeTotal`):**
   ```ts
   // كل fee من service_fee_ids:
   const feeAmount =
     fee.type === "percentage"
       ? roundCurrency((subtotal * Number(fee.amount || 0)) / 100) // دايمًا / 100
       : roundCurrency(Number(fee.amount || 0));

   const serviceFeeTotal = roundCurrency(sum(feeAmounts));
   ```

2. **الخصم على مستوى الطلب (`discountAmount`):**
   ```ts
   if (orderDiscountDoc) {
     const rate = Number(orderDiscountDoc.amount || 0);
     discountAmount =
       orderDiscountDoc.type === "percentage"
         ? roundCurrency(subtotal * (rate > 1 ? rate / 100 : rate))
         : roundCurrency(rate);
   } else if (Number(discount) > 0) {
     discountAmount = roundCurrency(Number(discount)); // قيمة ثابتة fallback
   }
   ```

3. **الكوبون (`couponAmount`):**
   ```ts
   couponAmount =
     coupon.type === "percentage"
       ? roundCurrency((subtotal * Number(coupon.amount || 0)) / 100) // دايمًا / 100
       : roundCurrency(Number(coupon.amount || 0));
   ```

4. **الخصم اليدوي (`appliedFreeDiscount`):**
   ```ts
   const maxFreeDiscount = Math.max(0, roundCurrency(subtotal - discountAmount - couponAmount));
   const appliedFreeDiscount = roundCurrency(
     Math.min(Math.max(0, Number(free_discount) || 0), maxFreeDiscount),
   );
   const totalDiscountAmount = roundCurrency(discountAmount + appliedFreeDiscount);
   ```

5. **ضريبة الطلب (`orderTaxAmount`):**
   ```ts
   if (orderTaxDoc) {
     const rate = Number(orderTaxDoc.amount || 0);
     orderTaxAmount =
       orderTaxDoc.type === "percentage"
         ? roundCurrency(subtotal * (rate > 1 ? rate / 100 : rate))
         : roundCurrency(rate);
   } else if (Number(tax_rate) > 0) {
     orderTaxAmount = roundCurrency((subtotal * Number(tax_rate)) / 100);
   }
   ```
   > **مهم:** ضرائب السطور (`lineTaxTotal`) **مابتتجمعش تاني** على الإجمالي لأنها محسوبة بالفعل جوه `finalPrice` و`subtotal`. اللي بيتجمع فوق `subtotal` هو `orderTaxAmount` بس.

### سادسًا: الإجمالي النهائي (`finalGrandTotal`)
```ts
const rawGrandTotal =
  subtotal -
  totalDiscountAmount -
  couponAmount -
  requestedGiftCardAmount +
  serviceFeeTotal +
  orderTaxAmount +
  Number(shipping || 0);

const finalGrandTotal = roundCurrency(Math.max(0, rawGrandTotal));
```

---

## 7) الـ Validation الأهم: `financials` (المطابقة بالقرش — من غير أي Tolerance)

```ts
const expectedPaidNow = isInstallment
  ? roundCurrency(Number(installmentCalculation.down_payment || 0))
  : finalGrandTotal;
```

الشرط ده بيتطبق لو `isInstallment === true` **أو** (`!isPending && !isDue`):

| الحالة | الشرط المطلوب | رسالة الخطأ لو اختلف |
|---|---|---|
| `expectedPaidNow > 0` | `financials` لازم تكون array غير فاضية | `Financials are required for completed sale (order_pending = 0)` *(أو للـ down payment في التقسيط)* |
| كل سطر في `financials` | لازم يحتوي على `account_id` (أو `id`) ObjectId صالح و `amount > 0` | `Invalid account_id in financials` / `Each payment line must have amount > 0` |
| **مجموع المدفوعات** | **`toCents(sum(amounts)) === toCents(expectedPaidNow)`** (مطابقة تامة، حتى فرق 0.01 يرفض!) | `Sum of payments (X.XX) must equal grand_total (Y.YY)` *(أو `down payment`)* |
| صلاحية الحساب | كل `account_id` لازم يكون موجود في `BankAccount` ومطابق لـ `warehouseId` و `status: true` و `in_POS: true` | `One of the financial accounts is not valid or not allowed in POS` |
| `expectedPaidNow === 0` | ممنوع إرسال `financials` فيها مبالغ `> 0` | `Grand total is 0 — no financials should be submitted for a fully-covered sale` |

---

## 8) التحقق من المخزن (Stock Check)

بيتم فحص **كل منتج** في `products` قبل إنشاء الفاتورة، ثم خصم ذري (atomic) بعد الإنشاء لـ `products` و `bundles` و `coupon` و `giftCard`:

1. لو فيه `product_price_id`: لازم يكون ObjectId صالح، موجود في `ProductPrice`، مربوط بالمخزن في `Product_Warehouse`، و `quantity >= requiredQty`.
2. لو مفيش `product_price_id`: لازم `product_id` يكون ObjectId صالح، مربوط بالمخزن في `Product_Warehouse`، و `quantity >= requiredQty`.
3. أثناء الخصم (لو `!isPending`):
   - لو الكمية خلصت بالتزامن → `Not enough stock (concurrent sale)`.
   - لو الكوبون خلص بالتزامن → `Coupon just ran out of stock — please retry without it`.
   - لو رصيد بطاقة الهدية اتغير بالتزامن → `Gift card balance changed concurrently — please retry`.

---

## 9) أشهر أسباب خطأ `Sum of payments must equal grand_total` في الفرونت

1. **خصم السطر اتخصم من `basePrice` بدل `priceAfterTax`** — الباك إند بيحسب خصم السطر على `basePrice + unitTax`.
2. **ضريبة السطر اتجمعت مرتين** — متجمعش `lineTaxTotal` تاني على `subtotal`.
3. **ضريبة أو خصم `fixed` اتحسب لعنصر ليه `product_price_id`** — الباك إند بيتجاهلهم (`0`) للـ variations.
4. **فرق تقريب (0.01)** — استخدم `roundCurrency` بعد كل عملية (`unitTax`، `priceAfterTax`، `unitDiscount`، `finalPrice`، `lineSubtotal`، `feeAmount`، `discountAmount`، `couponAmount`، `orderTaxAmount`، `finalGrandTotal`).
5. **نسبة مئوية = `1`** — في `calculateLineItemPricing` و`order_tax` و`order_discount` الشرط هو `rate > 1 ? rate / 100 : rate`، يعني قيمة `1` بتتحسب **100%** مش 1%، بعكس الكوبون ورسوم الخدمة و`tax_rate` اللي بيتقسموا دايمًا على `100`.
6. **تطبيق خصم المنتج تلقائيًا** — في الـ POS الخصم بيتطبّق بس لو اتبعت في `item.discount`.
7. **جمع `isGift: true` في الـ `subtotal`** — الهدايا لا تدخل في `subtotal`.
