import { Router } from "express";
import { Product, Store, Review, Order, User, nextId } from "../models/index.js";
import { canAccessStore, requireAuth } from "../middleware/auth.middleware.js";
import { listProductsWithMeta } from "../services/catalog.service.js";

const router = Router();

async function getProductDetail(id, user) {
  const all = await listProductsWithMeta();
  const product = all.find((p) => p.id === Number(id));
  if (!product) return null;

  const reviews = await Review.aggregate([
    { $match: { productId: Number(id) } },
    { $sort: { id: -1 } },
    {
      $lookup: {
        from: User.collection.name,
        localField: "userId",
        foreignField: "id",
        as: "user",
      },
    },
    { $unwind: "$user" },
    {
      $project: {
        _id: 0,
        id: 1,
        rating: 1,
        comment: 1,
        createdAt: 1,
        name: "$user.name",
        photoUrl: "$user.photoUrl",
      },
    },
  ]);

  let purchased = false;
  if (user) {
    purchased = Boolean(
      await Order.exists({
        userId: user.id,
        status: "Delivered",
        "items.productId": Number(id),
      })
    );
  }

  return {
    product,
    reviews,
    purchased,
    related: all
      .filter((p) => p.category === product.category && p.id !== product.id)
      .slice(0, 4),
  };
}

router.get("/", async (req, res, next) => {
  try {
    const q = req.query;
    if (q.id) {
      const detail = await getProductDetail(q.id, req.user);
      if (!detail) {
        return res.status(404).json({ error: "That product is no longer on the shelf." });
      }
      return res.json(detail);
    }

    const all = await listProductsWithMeta();
    let list = [...all];
    const search = String(q.q || "").toLowerCase().trim();
    if (search) {
      list = list.filter((p) =>
        [p.name, p.category, p.storeName, p.description, p.unit]
          .join(" ")
          .toLowerCase()
          .includes(search)
      );
    }
    if (q.category && q.category !== "All") {
      list = list.filter((p) => p.category === q.category);
    }
    if (q.store && q.store !== "All") {
      list = list.filter((p) => String(p.storeId) === String(q.store));
    }
    if (q.maxPrice) {
      list = list.filter((p) => (p.discountPrice ?? p.price) <= Number(q.maxPrice));
    }
    if (q.offers === "1") list = list.filter((p) => p.discountPrice != null);
    if (q.inStock === "1") list = list.filter((p) => p.stock > 0);
    if (q.minRating) list = list.filter((p) => p.rating >= Number(q.minRating));

    const sort = String(q.sort || "newest");
    const price = (p) => p.discountPrice ?? p.price;
    const byNewest = (a, b) =>
      new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime() ||
      Number(b.id || 0) - Number(a.id || 0);
    if (sort === "price-asc") list.sort((a, b) => price(a) - price(b));
    if (sort === "price-desc") list.sort((a, b) => price(b) - price(a));
    if (sort === "discount") {
      list.sort(
        (a, b) => (b.price - price(b)) / b.price - (a.price - price(a)) / a.price
      );
    }
    if (sort === "rating") list.sort((a, b) => b.rating - a.rating);
    if (sort === "popular") list.sort((a, b) => b.sold - a.sold);
    if (sort === "name") list.sort((a, b) => a.name.localeCompare(b.name));
    if (sort === "newest" || sort === "featured" || !["price-asc", "price-desc", "discount", "rating", "popular", "name"].includes(sort)) {
      list.sort(byNewest);
    }

    const stores = await Store.aggregate([
      {
        $lookup: {
          from: Product.collection.name,
          localField: "id",
          foreignField: "storeId",
          as: "products",
        },
      },
      {
        $lookup: {
          from: Order.collection.name,
          localField: "id",
          foreignField: "storeId",
          as: "orders",
        },
      },
      {
        $project: {
          _id: 0,
          id: 1,
          name: 1,
          area: 1,
          address: 1,
          image: 1,
          rating: 1,
          deliveryTime: 1,
          tagline: 1,
          productCount: { $size: "$products" },
          orderCount: { $size: "$orders" },
        },
      },
      { $sort: { id: 1 } },
    ]);

    const categories = [...new Set(all.map((p) => p.category))];
    const categoryCounts = Object.fromEntries(
      categories.map((c) => [c, all.filter((p) => p.category === c).length])
    );

    const total = list.length;
    const page = Math.max(1, Number(q.page || 1));
    const pageSize = Number(q.pageSize || 0);
    const paged = pageSize ? list.slice((page - 1) * pageSize, page * pageSize) : list;

    return res.json({
      products: paged,
      total,
      page,
      pages: pageSize ? Math.max(1, Math.ceil(total / pageSize)) : 1,
      stores,
      categories,
      categoryCounts,
    });
  } catch (err) {
    return next(err);
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    const detail = await getProductDetail(req.params.id, req.user);
    if (!detail) {
      return res.status(404).json({ error: "That product is no longer on the shelf." });
    }
    return res.json(detail);
  } catch (err) {
    return next(err);
  }
});

router.post("/", requireAuth, async (req, res, next) => {
  try {
    const b = req.body || {};
    if (b.action === "review") {
      const ok = await Order.exists({
        userId: req.user.id,
        status: "Delivered",
        "items.productId": Number(b.productId),
      });
      if (!ok) {
        return res.status(403).json({
          error: "Only customers who have received this product can review it.",
        });
      }
      if (!String(b.comment || "").trim()) {
        return res.status(400).json({ error: "Write a few words first." });
      }
      await Review.create({
        id: await nextId("reviews"),
        userId: req.user.id,
        productId: Number(b.productId),
        rating: Math.min(5, Math.max(1, Number(b.rating || 5))),
        comment: String(b.comment).trim(),
      });
      return res.json({ ok: true });
    }

    if (req.user.role !== "manager" && req.user.role !== "store_manager") {
      return res.status(403).json({
        error: "Only a store manager can add products.",
        code: "FORBIDDEN_ROLE",
      });
    }
    if (!req.user.storeId) {
      return res.status(403).json({
        error: "Store manager account is missing store assignment.",
        code: "STORE_NOT_ASSIGNED",
      });
    }
    if (!b.name?.trim() || !Number(b.price)) {
      return res.status(400).json({ error: "Product name and price are required." });
    }
    const product = await Product.create({
      id: await nextId("products"),
      name: b.name.trim(),
      category: b.category || "Vegetables",
      description: b.description || "",
      unit: b.unit || "1 pc",
      price: Number(b.price),
      discountPrice: b.discountPrice ? Number(b.discountPrice) : null,
      stock: Number(b.stock || 0),
      image:
        b.image ||
        "https://images.pexels.com/photos/9705821/pexels-photo-9705821.jpeg?auto=compress&cs=tinysrgb&w=900",
      storeId: req.user.storeId,
      featured: Boolean(b.featured),
      rating: 4.7,
      sold: 0,
    });
    return res.status(201).json({ product: product.toJSON() });
  } catch (err) {
    return next(err);
  }
});

async function handleUpdateProduct(req, res, id) {
  const b = req.body || {};
  const p = await Product.findOne({ id: Number(id) });
  if (!p) return res.status(404).json({ error: "Product not found." });
  if (!canAccessStore(req.user, p.storeId)) {
    return res.status(403).json({
      error: "You can only manage products from your own store.",
      code: "STORE_FORBIDDEN",
    });
  }
  p.name = b.name ?? p.name;
  p.category = b.category ?? p.category;
  p.description = b.description ?? p.description;
  p.unit = b.unit ?? p.unit;
  p.price = Number(b.price ?? p.price);
  if (b.discountPrice === "" || b.discountPrice === null) p.discountPrice = null;
  else if (b.discountPrice !== undefined) p.discountPrice = Number(b.discountPrice);
  p.stock = Number(b.stock ?? p.stock);
  p.image = b.image || p.image;
  p.featured = b.featured ?? p.featured;
  await p.save();
  return res.json({ product: p.toJSON() });
}

router.put("/", requireAuth, (req, res, next) =>
  handleUpdateProduct(req, res, req.body?.id).catch(next)
);
router.put("/:id", requireAuth, (req, res, next) =>
  handleUpdateProduct(req, res, req.params.id).catch(next)
);

async function handleDeleteProduct(req, res, id) {
  const p = await Product.findOne({ id: Number(id) }).lean();
  if (!p) return res.status(404).json({ error: "Product not found." });
  if (!canAccessStore(req.user, p.storeId)) {
    return res.status(403).json({
      error: "You can only manage products from your own store.",
      code: "STORE_FORBIDDEN",
    });
  }
  await Product.deleteOne({ id: Number(id) });
  return res.json({ ok: true });
}

router.delete("/", requireAuth, (req, res, next) =>
  handleDeleteProduct(req, res, req.query.id).catch(next)
);
router.delete("/:id", requireAuth, (req, res, next) =>
  handleDeleteProduct(req, res, req.params.id).catch(next)
);

export default router;
