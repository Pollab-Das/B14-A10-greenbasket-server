import { Router } from "express";
import { CartItem, Wishlist, Product, Store, nextId } from "../models/index.js";
import { requireAuth } from "../middleware/auth.middleware.js";

const router = Router();

async function getState(userId) {
  const cart = await CartItem.aggregate([
    { $match: { userId } },
    { $sort: { id: 1 } },
    {
      $lookup: {
        from: Product.collection.name,
        localField: "productId",
        foreignField: "id",
        as: "p",
      },
    },
    { $unwind: "$p" },
    {
      $addFields: {
        "p.storeId": { $ifNull: ["$p.storeId", "$p.store_id"] },
        "p.discountPrice": { $ifNull: ["$p.discountPrice", "$p.discount_price"] },
      },
    },
    {
      $lookup: {
        from: Store.collection.name,
        let: { storeId: "$p.storeId" },
        pipeline: [{ $match: { $expr: { $eq: ["$id", "$$storeId"] } } }, { $limit: 1 }],
        as: "s",
      },
    },
    { $unwind: { path: "$s", preserveNullAndEmptyArrays: true } },
    {
      $project: {
        _id: 0,
        id: 1,
        qty: 1,
        productId: 1,
        name: "$p.name",
        image: "$p.image",
        unit: "$p.unit",
        price: "$p.price",
        discountPrice: "$p.discountPrice",
        stock: "$p.stock",
        category: "$p.category",
        storeId: "$p.storeId",
        storeName: { $ifNull: ["$s.name", "GreenBasket Store"] },
      },
    },
  ]);
  const wishRows = await Wishlist.find({ userId }, { _id: 0, productId: 1 }).lean();
  return { cart, wishlist: wishRows.map((w) => w.productId) };
}

router.get("/", async (req, res, next) => {
  try {
    if (!req.user) return res.json({ cart: [], wishlist: [] });
    return res.json(await getState(req.user.id));
  } catch (err) {
    return next(err);
  }
});

router.post("/", requireAuth, async (req, res, next) => {
  try {
    const b = req.body || {};
    const userId = req.user.id;
    const productId = Number(b.productId);

    if (b.action === "wishlist") {
      const existing = await Wishlist.findOne({ userId, productId });
      if (existing) await Wishlist.deleteOne({ _id: existing._id });
      else await Wishlist.create({ userId, productId });
      return res.json(await getState(userId));
    }

    if (b.action === "remove") {
      await CartItem.deleteOne({ userId, productId });
      return res.json(await getState(userId));
    }

    if (b.action === "clear") {
      await CartItem.deleteMany({ userId });
      return res.json(await getState(userId));
    }

    const p = await Product.findOne({ id: productId }).lean();
    if (!p) return res.status(404).json({ error: "Product not found." });
    const stock = Number(p.stock || 0);
    if (stock <= 0) {
      return res.status(400).json({ error: `${p.name} is out of stock right now.` });
    }

    const existing = await CartItem.findOne({ userId, productId });
    const wanted =
      b.action === "set" ? Number(b.qty) : (existing?.qty || 0) + Number(b.qty || 1);
    const qty = Math.max(0, Math.min(wanted, stock));

    if (qty === 0) {
      if (existing) await CartItem.deleteOne({ _id: existing._id });
    } else if (existing) {
      existing.qty = qty;
      await existing.save();
    } else {
      await CartItem.create({
        id: await nextId("cart_items"),
        userId,
        productId,
        qty,
      });
    }

    const state = await getState(userId);
    return res.json({ ...state, capped: wanted > stock });
  } catch (err) {
    // Deduplicate on unique-index race: update existing row instead of failing.
    if (err?.code === 11000) {
      const existing = await CartItem.findOne({ userId, productId });
      if (existing) {
        const p = await Product.findOne({ id: productId }).lean();
        const stock = Number(p?.stock || 0);
        const wanted = (existing.qty || 0) + Number(b.qty || 1);
        existing.qty = Math.max(1, Math.min(wanted, stock || wanted));
        await existing.save();
        const state = await getState(userId);
        return res.json({ ...state, capped: wanted > (stock || wanted) });
      }
    }
    return next(err);
  }
});

export default router;
