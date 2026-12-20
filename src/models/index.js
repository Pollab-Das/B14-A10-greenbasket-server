import mongoose from "mongoose";

const counterSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  seq: { type: Number, default: 0 },
});
export const Counter =
  mongoose.models.Counter || mongoose.model("Counter", counterSchema);

export async function nextId(name) {
  const doc = await Counter.findByIdAndUpdate(
    name,
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  );
  return doc.seq;
}

export async function setCounterAtLeast(name, value) {
  await Counter.findByIdAndUpdate(
    name,
    { $max: { seq: value } },
    { upsert: true }
  );
}

const cleanJson = {
  versionKey: false,
  transform: (_doc, ret) => {
    delete ret._id;
    return ret;
  },
};

const userSchema = new mongoose.Schema(
  {
    id: { type: Number, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    photoUrl: { type: String, default: "" },
    role: {
      type: String,
      enum: ["admin", "manager", "customer"],
      default: "customer",
      index: true,
    },
    active: { type: Boolean, default: true },
    storeId: { type: Number, default: null, index: true },
    phone: { type: String, default: "" },
    address: { type: String, default: "" },
    provider: { type: String, default: "email" },
  },
  { timestamps: true, toJSON: cleanJson }
);

const storeSchema = new mongoose.Schema(
  {
    id: { type: Number, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true },
    area: { type: String, default: "Dhaka" },
    address: { type: String, default: "" },
    image: { type: String, default: "" },
    rating: { type: Number, default: 4.8 },
    deliveryTime: { type: String, default: "35–50 min" },
    tagline: { type: String, default: "" },
    managerId: { type: Number, default: null },
  },
  { timestamps: true, toJSON: cleanJson }
);

const productSchema = new mongoose.Schema(
  {
    id: { type: Number, required: true, unique: true, index: true },
    name: { type: String, required: true, trim: true },
    category: { type: String, required: true, index: true },
    description: { type: String, default: "" },
    unit: { type: String, default: "1 pc" },
    price: { type: Number, required: true },
    discountPrice: { type: Number, default: null },
    stock: { type: Number, default: 0 },
    image: { type: String, default: "" },
    storeId: { type: Number, required: true, index: true },
    featured: { type: Boolean, default: false },
    rating: { type: Number, default: 4.7 },
    sold: { type: Number, default: 0 },
  },
  { timestamps: true, toJSON: cleanJson }
);

const cartItemSchema = new mongoose.Schema(
  {
    id: { type: Number, required: true, unique: true },
    userId: { type: Number, required: true, index: true },
    productId: { type: Number, required: true },
    qty: { type: Number, default: 1, min: 1 },
  },
  { timestamps: true, toJSON: cleanJson }
);
cartItemSchema.index({ userId: 1, productId: 1 }, { unique: true });

const orderItemSchema = new mongoose.Schema(
  {
    productId: Number,
    name: String,
    image: String,
    unit: String,
    storeId: Number,
    price: Number,
    qty: Number,
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    id: { type: Number, required: true, unique: true, index: true },
    orderNumber: { type: String, required: true, unique: true },
    paymentGroup: { type: String, default: "", index: true },
    userId: { type: Number, required: true, index: true },
    storeId: { type: Number, required: true, index: true },
    customerName: { type: String, required: true },
    phone: { type: String, required: true },
    address: { type: String, required: true },
    slot: { type: String, default: "As soon as possible" },
    items: { type: [orderItemSchema], default: [] },
    subtotal: { type: Number, required: true },
    discount: { type: Number, default: 0 },
    delivery: { type: Number, default: 60 },
    total: { type: Number, required: true },
    coupon: { type: String, default: "" },
    paymentMethod: { type: String, default: "Cash on Delivery" },
    paymentStatus: { type: String, default: "Unpaid", index: true },
    status: { type: String, default: "Pending", index: true },
  },
  { timestamps: true, toJSON: cleanJson }
);

const transactionSchema = new mongoose.Schema(
  {
    id: { type: Number, required: true, unique: true, index: true },
    transactionId: { type: String, required: true, unique: true },
    paymentGroup: { type: String, default: "", index: true },
    orderId: { type: Number, required: true, index: true },
    userId: { type: Number, required: true, index: true },
    amount: { type: Number, required: true },
    status: { type: String, default: "Unpaid", index: true },
    method: { type: String, default: "Cash on Delivery" },
  },
  { timestamps: true, toJSON: cleanJson }
);

const wishlistSchema = new mongoose.Schema(
  {
    userId: { type: Number, required: true, index: true },
    productId: { type: Number, required: true },
  },
  { timestamps: true, toJSON: cleanJson }
);
wishlistSchema.index({ userId: 1, productId: 1 }, { unique: true });

const couponSchema = new mongoose.Schema(
  {
    id: { type: Number, required: true, unique: true, index: true },
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    percent: { type: Number, required: true },
    maxDiscount: { type: Number, default: 200 },
    minOrder: { type: Number, default: 0 },
    usageLimit: { type: Number, default: 100 },
    used: { type: Number, default: 0 },
    expires: { type: String, default: "2027-12-31" },
    active: { type: Boolean, default: true },
  },
  { timestamps: true, toJSON: cleanJson }
);

const reviewSchema = new mongoose.Schema(
  {
    id: { type: Number, required: true, unique: true, index: true },
    userId: { type: Number, required: true, index: true },
    productId: { type: Number, required: true, index: true },
    rating: { type: Number, default: 5, min: 1, max: 5 },
    comment: { type: String, required: true },
  },
  { timestamps: true, toJSON: cleanJson }
);

export const User = mongoose.models.User || mongoose.model("User", userSchema);
export const Store = mongoose.models.Store || mongoose.model("Store", storeSchema);
export const Product =
  mongoose.models.Product || mongoose.model("Product", productSchema);
export const CartItem =
  mongoose.models.CartItem || mongoose.model("CartItem", cartItemSchema);
export const Order = mongoose.models.Order || mongoose.model("Order", orderSchema);
export const Transaction =
  mongoose.models.Transaction || mongoose.model("Transaction", transactionSchema);
export const Wishlist =
  mongoose.models.Wishlist || mongoose.model("Wishlist", wishlistSchema);
export const Coupon =
  mongoose.models.Coupon || mongoose.model("Coupon", couponSchema);
export const Review =
  mongoose.models.Review || mongoose.model("Review", reviewSchema);
