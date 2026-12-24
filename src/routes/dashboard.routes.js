import { Router } from "express";
import {
  User,
  Store,
  Product,
  Order,
  Transaction,
  Coupon,
  nextId,
} from "../models/index.js";
import { requireAuth, requireRole } from "../middleware/auth.middleware.js";
import { listProductsWithMeta } from "../services/catalog.service.js";

const router = Router();
const isManagerRole = (role) => role === "manager" || role === "store_manager";

/**
 * MongoDB Aggregation Pipelines for role-scoped dashboard analytics.
 * Uses $match, $group, $facet, and $lookup — zero hardcoded stats.
 */
router.get("/", requireAuth, async (req, res, next) => {
  try {
    const user = req.user;
    const orderMatch =
      user.role === "admin"
        ? {}
        : isManagerRole(user.role)
        ? { storeId: user.storeId }
        : { userId: user.id };
    const productMatch =
      isManagerRole(user.role) ? { storeId: user.storeId } : {};

    const [
      customers,
      managers,
      storesCount,
      productFacets,
      orderFacets,
      byStatus,
      byCategory,
      last7Days,
      orderRows,
    ] = await Promise.all([
      User.countDocuments({ role: "customer" }),
      User.countDocuments({ role: { $in: ["manager", "store_manager"] } }),
      Store.countDocuments(),
      Product.aggregate([
        { $match: productMatch },
        {
          $group: {
            _id: null,
            products: { $sum: 1 },
            availableProducts: { $sum: { $cond: [{ $gt: ["$stock", 0] }, 1, 0] } },
            lowStock: {
              $sum: {
                $cond: [
                  { $and: [{ $gte: ["$stock", 1] }, { $lte: ["$stock", 10] }] },
                  1,
                  0,
                ],
              },
            },
            outOfStock: { $sum: { $cond: [{ $eq: ["$stock", 0] }, 1, 0] } },
          },
        },
      ]),
      Order.aggregate([
        { $match: orderMatch },
        {
          $group: {
            _id: null,
            orders: { $sum: 1 },
            pending: { $sum: { $cond: [{ $eq: ["$status", "Pending"] }, 1, 0] } },
            delivered: { $sum: { $cond: [{ $eq: ["$status", "Delivered"] }, 1, 0] } },
            cancelled: { $sum: { $cond: [{ $eq: ["$status", "Cancelled"] }, 1, 0] } },
            active: {
              $sum: {
                $cond: [
                  {
                    $in: [
                      "$status",
                      ["Confirmed", "Processing", "Ready for Delivery", "Out for Delivery"],
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            revenue: {
              $sum: { $cond: [{ $eq: ["$paymentStatus", "Paid"] }, "$total", 0] },
            },
            grossSales: {
              $sum: { $cond: [{ $ne: ["$status", "Cancelled"] }, "$total", 0] },
            },
            avgOrder: {
              $avg: { $cond: [{ $ne: ["$status", "Cancelled"] }, "$total", null] },
            },
          },
        },
      ]),
      Order.aggregate([
        { $match: orderMatch },
        { $group: { _id: "$status", n: { $sum: 1 } } },
        { $project: { _id: 0, status: "$_id", n: 1 } },
        { $sort: { n: -1 } },
      ]),
      Product.aggregate([
        { $match: productMatch },
        {
          $group: {
            _id: "$category",
            products: { $sum: 1 },
            stock: { $sum: "$stock" },
            sold: { $sum: "$sold" },
          },
        },
        { $project: { _id: 0, category: "$_id", products: 1, stock: 1, sold: 1 } },
        { $sort: { sold: -1 } },
      ]),
      Order.aggregate([
        {
          $match: {
            ...orderMatch,
            createdAt: { $gte: new Date(Date.now() - 7 * 86400000) },
          },
        },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
            orders: { $sum: 1 },
            revenue: {
              $sum: { $cond: [{ $ne: ["$status", "Cancelled"] }, "$total", 0] },
            },
          },
        },
      ]),
      Order.aggregate([
        { $match: orderMatch },
        { $sort: { createdAt: -1, id: -1 } },
        {
          $lookup: {
            from: Store.collection.name,
            localField: "storeId",
            foreignField: "id",
            as: "store",
          },
        },
        { $unwind: "$store" },
        {
          $lookup: {
            from: User.collection.name,
            localField: "userId",
            foreignField: "id",
            as: "customer",
          },
        },
        { $unwind: "$customer" },
        {
          $project: {
            _id: 0,
            id: 1,
            orderNumber: 1,
            paymentGroup: 1,
            userId: 1,
            storeId: 1,
            customerName: 1,
            phone: 1,
            address: 1,
            slot: 1,
            items: 1,
            subtotal: 1,
            discount: 1,
            delivery: 1,
            total: 1,
            coupon: 1,
            paymentMethod: 1,
            paymentStatus: 1,
            status: 1,
            createdAt: 1,
            storeName: "$store.name",
            storeArea: "$store.area",
            customerEmail: "$customer.email",
          },
        },
      ]),
    ]);

    const pStat = productFacets[0] || {
      products: 0,
      availableProducts: 0,
      lowStock: 0,
      outOfStock: 0,
    };
    const oStat = orderFacets[0] || {
      orders: 0,
      pending: 0,
      delivered: 0,
      cancelled: 0,
      active: 0,
      revenue: 0,
      grossSales: 0,
      avgOrder: 0,
    };

    const dayMap = new Map(last7Days.map((d) => [d._id, d]));
    const series = Array.from({ length: 7 }).map((_, i) => {
      const dt = new Date(Date.now() - (6 - i) * 86400000);
      const key = dt.toISOString().slice(0, 10);
      const row = dayMap.get(key) || { orders: 0, revenue: 0 };
      return {
        label: dt.toLocaleDateString("en-US", { weekday: "short" }),
        date: dt.toLocaleDateString("en-US", { month: "short", day: "2-digit" }),
        orders: row.orders,
        revenue: row.revenue,
      };
    });

    const out = {
      stats: {
        customers,
        managers,
        stores: storesCount,
        ...pStat,
        ...oStat,
        avgOrder: Math.round(oStat.avgOrder || 0),
      },
      series,
      byStatus,
      byCategory,
      orders: orderRows,
    };

    if (user.role === "admin") {
      const txStatus = String(req.query.status || "").trim();
      const txMatch = txStatus && txStatus !== "All" ? { status: txStatus } : {};
      const [mgrRows, txRows, custRows, couponRows, storeRows] = await Promise.all([
        User.aggregate([
          { $match: { role: { $in: ["manager", "store_manager"] } } },
          { $sort: { id: 1 } },
          {
            $lookup: {
              from: Store.collection.name,
              localField: "storeId",
              foreignField: "id",
              as: "store",
            },
          },
          { $unwind: { path: "$store", preserveNullAndEmptyArrays: true } },
          {
            $lookup: {
              from: Product.collection.name,
              localField: "storeId",
              foreignField: "storeId",
              as: "prods",
            },
          },
          {
            $lookup: {
              from: Order.collection.name,
              localField: "storeId",
              foreignField: "storeId",
              as: "ords",
            },
          },
          {
            $project: {
              _id: 0,
              id: 1,
              name: 1,
              email: 1,
              photoUrl: 1,
              active: 1,
              phone: 1,
              storeId: 1,
              storeName: "$store.name",
              area: "$store.area",
              products: { $size: "$prods" },
              orders: { $size: "$ords" },
              revenue: {
                $sum: {
                  $map: {
                    input: {
                      $filter: {
                        input: "$ords",
                        as: "o",
                        cond: { $eq: ["$$o.paymentStatus", "Paid"] },
                      },
                    },
                    as: "po",
                    in: "$$po.total",
                  },
                },
              },
            },
          },
        ]),
        Transaction.aggregate([
          { $match: txMatch },
          { $sort: { createdAt: -1, id: -1 } },
          {
            $lookup: {
              from: Order.collection.name,
              localField: "orderId",
              foreignField: "id",
              as: "order",
            },
          },
          { $unwind: "$order" },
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
            $lookup: {
              from: Store.collection.name,
              localField: "order.storeId",
              foreignField: "id",
              as: "store",
            },
          },
          { $unwind: "$store" },
          {
            $project: {
              _id: 0,
              id: 1,
              transactionId: 1,
              amount: 1,
              status: 1,
              method: 1,
              createdAt: 1,
              orderNumber: "$order.orderNumber",
              customer: "$user.name",
              email: "$user.email",
              storeName: "$store.name",
            },
          },
        ]),
        User.aggregate([
          { $match: { role: "customer" } },
          {
            $lookup: {
              from: Order.collection.name,
              localField: "id",
              foreignField: "userId",
              as: "ords",
            },
          },
          {
            $project: {
              _id: 0,
              id: 1,
              name: 1,
              email: 1,
              photoUrl: 1,
              phone: 1,
              createdAt: 1,
              orders: { $size: "$ords" },
              spent: {
                $sum: {
                  $map: {
                    input: {
                      $filter: {
                        input: "$ords",
                        as: "o",
                        cond: { $ne: ["$$o.status", "Cancelled"] },
                      },
                    },
                    as: "ao",
                    in: "$$ao.total",
                  },
                },
              },
            },
          },
          { $sort: { spent: -1 } },
        ]),
        Coupon.find({}, { _id: 0 }).sort({ id: 1 }).lean(),
        Store.aggregate([
          {
            $lookup: {
              from: Product.collection.name,
              localField: "id",
              foreignField: "storeId",
              as: "prods",
            },
          },
          {
            $lookup: {
              from: Order.collection.name,
              localField: "id",
              foreignField: "storeId",
              as: "ords",
            },
          },
          {
            $project: {
              _id: 0,
              id: 1,
              name: 1,
              area: 1,
              rating: 1,
              deliveryTime: 1,
              image: 1,
              products: { $size: "$prods" },
              orders: { $size: "$ords" },
              revenue: {
                $sum: {
                  $map: {
                    input: {
                      $filter: {
                        input: "$ords",
                        as: "o",
                        cond: { $eq: ["$$o.paymentStatus", "Paid"] },
                      },
                    },
                    as: "po",
                    in: "$$po.total",
                  },
                },
              },
            },
          },
          { $sort: { revenue: -1 } },
        ]),
      ]);

      out.managers = mgrRows;
      out.transactions = txRows;
      out.customers = custRows;
      out.coupons = couponRows;
      out.stores = storeRows;
    }

    if (isManagerRole(user.role)) {
      out.myProducts = await listProductsWithMeta({ storeId: user.storeId });
      out.store = await Store.findOne({ id: user.storeId }, { _id: 0 }).lean();
    }

    return res.json(out);
  } catch (err) {
    return next(err);
  }
});

router.post("/", requireAuth, async (req, res, next) => {
  try {
    const b = req.body || {};
    const user = req.user;

    // Manager-only: manage own assigned store
    if (b.action === "save-store") {
      if (!isManagerRole(user.role) || !user.storeId) return res.status(403).json({ error: "Only an assigned store manager can update store details." });
      const store = await Store.findOne({ id: Number(user.storeId) });
      if (!store) return res.status(404).json({ error: "Store not found." });
      const name = String(b.name ?? store.name).trim();
      if (!name) return res.status(400).json({ error: "Store name is required." });
      store.name = name;
      store.area = String(b.area ?? store.area).trim() || store.area;
      store.address = String(b.address ?? store.address).trim();
      store.image = String(b.image ?? store.image).trim();
      store.deliveryTime = String(b.deliveryTime ?? store.deliveryTime).trim() || store.deliveryTime;
      store.tagline = String(b.tagline ?? store.tagline).trim();
      await store.save();
      return res.json({ ok: true, store: store.toJSON() });
    }
    if (b.action === "delete-store") {
      if (!isManagerRole(user.role) || !user.storeId) return res.status(403).json({ error: "Only an assigned store manager can delete their store." });
      const store = await Store.findOne({ id: Number(user.storeId) }).lean();
      if (!store) return res.status(404).json({ error: "Store not found." });
      // Safe cleanup: remove store catalog; keep historical orders/transactions.
      await Product.deleteMany({ storeId: Number(user.storeId) });
      await Store.deleteOne({ id: Number(user.storeId) });
      await User.updateOne({ id: Number(user.id) }, { $set: { storeId: null, active: false } });
      return res.json({ ok: true, deletedStoreId: Number(user.storeId) });
    }

    // Admin-only actions below
    if (!["toggle-manager","coupon","delete-coupon","approve-manager","deny-manager","change-role"].includes(String(b.action))) {
      return res.status(400).json({ error: "Unknown action." });
    }
    if (user.role !== "admin") return res.status(403).json({ error: "Admin access required." });

    if (b.action === "toggle-manager" || b.action === "approve-manager" || b.action === "deny-manager") {
      const u = await User.findOne({ id: Number(b.id), role: { $in: ["manager", "store_manager"] } });
      if (!u) return res.status(404).json({ error: "Manager not found." });
      u.active = b.action === "approve-manager" ? true : b.action === "deny-manager" ? false : !u.active;
      await u.save();
      return res.json({ ok: true, active: u.active });
    }

    if (b.action === "change-role") {
      const targetId = Number(b.id);
      const role = String(b.role || "").trim();
      const allowed = ["admin", "manager", "customer"];
      if (!allowed.includes(role)) return res.status(400).json({ error: "Invalid role." });
      if (targetId === Number(user.id)) return res.status(400).json({ error: "You cannot change your own role." });
      const target = await User.findOne({ id: targetId });
      if (!target) return res.status(404).json({ error: "User not found." });
      // Prevent removing last active admin
      if (target.role === "admin" && role !== "admin") {
        const adminCount = await User.countDocuments({ role: "admin", active: true });
        if (adminCount <= 1 && target.active) return res.status(400).json({ error: "Cannot demote the last active admin." });
      }
      const nextStoreId = role === "manager"
        ? (b.storeId !== undefined && b.storeId !== null && b.storeId !== "" ? Number(b.storeId) : Number(target.storeId))
        : null;
      if (role === "manager") {
        if (!Number.isFinite(nextStoreId) || nextStoreId <= 0) {
          return res.status(400).json({ error: "A valid storeId is required when assigning the manager role." });
        }
        const store = await Store.findOne({ id: nextStoreId }).lean();
        if (!store) return res.status(404).json({ error: "Store not found for manager assignment." });
        target.storeId = nextStoreId;
      } else {
        target.storeId = null;
      }
      target.role = role;
      await target.save();
      return res.json({ ok: true, user: { id: target.id, role: target.role, storeId: target.storeId ?? null, active: target.active } });
    }

    if (b.action === "coupon") {
      if (!b.code?.trim() || !Number(b.percent)) {
        return res.status(400).json({ error: "A code and a percentage are required." });
      }
      const code = String(b.code).toUpperCase().trim();
      const existing = await Coupon.findOne({ code });
      if (existing) {
        existing.percent = Number(b.percent);
        existing.active = true;
        await existing.save();
      } else {
        await Coupon.create({
          id: await nextId("coupons"),
          code,
          percent: Number(b.percent),
          maxDiscount: Number(b.maxDiscount || 200),
          minOrder: Number(b.minOrder || 0),
          usageLimit: Number(b.usageLimit || 100),
          expires: b.expires || "2027-12-31",
          active: true,
        });
      }
      return res.json({ ok: true });
    }
    if (b.action === "delete-coupon") {
      await Coupon.deleteOne({ id: Number(b.id) });
      return res.json({ ok: true });
    }
    return res.status(400).json({ error: "Unknown action." });
  } catch (err) {
    return next(err);
  }
});

export default router;
