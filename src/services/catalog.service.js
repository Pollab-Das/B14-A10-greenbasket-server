import { Product, Store, Review } from "../models/index.js";

/**
 * Joins products with store metadata and review counts using a MongoDB aggregation pipeline.
 */
export async function listProductsWithMeta(match = {}) {
  return Product.aggregate([
    { $match: match },
    {
      $addFields: {
        storeId: { $ifNull: ["$storeId", "$store_id"] },
        discountPrice: { $ifNull: ["$discountPrice", "$discount_price"] },
      },
    },
    {
      $lookup: {
        from: Store.collection.name,
        let: { storeId: "$storeId" },
        pipeline: [
          { $match: { $expr: { $eq: ["$id", "$$storeId"] } } },
          { $limit: 1 },
        ],
        as: "store",
      },
    },
    { $unwind: "$store" },
    {
      $lookup: {
        from: Review.collection.name,
        localField: "id",
        foreignField: "productId",
        as: "revs",
      },
    },
    {
      $project: {
        _id: 0,
        id: 1,
        name: 1,
        category: 1,
        description: 1,
        unit: 1,
        price: 1,
        discountPrice: 1,
        stock: 1,
        image: 1,
        storeId: 1,
        featured: 1,
        rating: 1,
        sold: 1,
        createdAt: 1,
        storeName: "$store.name",
        storeArea: "$store.area",
        deliveryTime: "$store.deliveryTime",
        storeRating: "$store.rating",
        storeAddress: "$store.address",
        storeImage: "$store.image",
        storeTagline: "$store.tagline",
        reviewCount: { $size: "$revs" },
      },
    },
    { $sort: { createdAt: -1, _id: -1 } },
  ]);
}
