import {
  User,
  Store,
  Product,
  Order,
  Transaction,
  Coupon,
  Review,
  setCounterAtLeast,
} from "../models/index.js";
import { hashPassword, uid } from "../utils/auth.js";

const U = (id) =>
  `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=900&q=80`;
const P = (id) =>
  `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?auto=compress&cs=tinysrgb&w=1000`;
const avatar = (n) =>
  `https://randomuser.me/api/portraits/${n % 2 ? "women" : "men"}/${n}.jpg`;

export async function seedIfEmpty() {
  const count = await Product.countDocuments();
  if (count > 0) return false;

  console.log("[GreenBasket Server] Seeding initial marketplace data...");

  const storeDocs = [
    { id: 1, name: "Harvest Lane", area: "Dhanmondi", address: "House 12, Road 5, Dhanmondi, Dhaka", image: P(9705821), rating: 4.9, deliveryTime: "30–45 min", tagline: "Morning vegetables from Bogura & Jessore, weighed to order.", managerId: 2 },
    { id: 2, name: "Roots & Grains", area: "Banani", address: "Road 11, Banani, Dhaka", image: P(264636), rating: 4.8, deliveryTime: "35–50 min", tagline: "Sourdough, imported cheese and a very serious coffee shelf.", managerId: 3 },
    { id: 3, name: "The Daily Basket", area: "Uttara", address: "Sector 7, Uttara, Dhaka", image: P(5473228), rating: 4.7, deliveryTime: "40–55 min", tagline: "The neighbourhood weekly shop, priced like a neighbour.", managerId: 4 },
    { id: 4, name: "FreshPort Pantry", area: "Mirpur", address: "Mirpur 10, Dhaka", image: P(319798), rating: 4.8, deliveryTime: "35–50 min", tagline: "Rice, honey, oils and dry goods sourced straight from producers.", managerId: 5 },
  ];
  await Store.insertMany(storeDocs);

  const userDocs = [
    { id: 1, name: "Nusrat Jahan", email: "admin@greenbasket.com", passwordHash: hashPassword("Admin123"), role: "admin", photoUrl: avatar(47), phone: "01711-000001", address: "GreenBasket HQ, Gulshan, Dhaka" },
    { id: 2, name: "Rahat Chowdhury", email: "manager@greenbasket.com", passwordHash: hashPassword("Manager123"), role: "manager", storeId: 1, photoUrl: avatar(32), phone: "01711-000002", address: "Dhanmondi, Dhaka" },
    { id: 3, name: "Farhana Islam", email: "farhana@rootsandgrains.com", passwordHash: hashPassword("Manager123"), role: "manager", storeId: 2, photoUrl: avatar(44), phone: "01711-000003", address: "Banani, Dhaka" },
    { id: 4, name: "Tanvir Ahmed", email: "tanvir@dailybasket.com", passwordHash: hashPassword("Manager123"), role: "manager", storeId: 3, photoUrl: avatar(22), phone: "01711-000004", address: "Uttara, Dhaka" },
    { id: 5, name: "Shamima Akter", email: "shamima@freshport.com", passwordHash: hashPassword("Manager123"), role: "manager", storeId: 4, photoUrl: avatar(68), phone: "01711-000005", address: "Mirpur, Dhaka" },
    { id: 6, name: "Ayesha Rahman", email: "customer@greenbasket.com", passwordHash: hashPassword("Customer123"), role: "customer", photoUrl: avatar(65), phone: "01819-445566", address: "Flat 7B, Road 8, Dhanmondi, Dhaka" },
    { id: 7, name: "Imran Hossain", email: "imran@example.com", passwordHash: hashPassword("Customer123"), role: "customer", photoUrl: avatar(12), phone: "01612-223344", address: "Banani, Dhaka" },
    { id: 8, name: "Sabina Yeasmin", email: "sabina@example.com", passwordHash: hashPassword("Customer123"), role: "customer", photoUrl: avatar(26), phone: "01515-778899", address: "Uttara, Dhaka" },
    { id: 9, name: "Arif Chowdhury", email: "arif@example.com", passwordHash: hashPassword("Customer123"), role: "customer", photoUrl: avatar(54), phone: "01919-112233", address: "Mirpur, Dhaka" },
    { id: 10, name: "Mitu Sarker", email: "mitu@example.com", passwordHash: hashPassword("Customer123"), role: "customer", photoUrl: avatar(33), phone: "01313-556677", address: "Mohammadpur, Dhaka" },
  ];
  await User.insertMany(userDocs);

  const rawProducts = [
    ["Deshi Vine Tomatoes","Vegetables","Sun-ripened local tomatoes with real acidity — the ones that make a curry taste finished. Hand-sorted every morning, never cold-stored.","1 kg",120,95,42,U("1592924357228-91a4daadcfea"),1,true,4.9,812],
    ["Hass Avocado","Fruits","Ready in a day, not a week. We ripen these in-store and only list them when they give slightly under the thumb.","2 pcs",480,420,18,U("1523049673857-eb18f1d7b578"),2,true,4.8,340],
    ["Sagor Bananas","Fruits","A full dozen of sweet, fragrant Sagor bananas from Narsingdi.","12 pcs",140,null,65,U("1571771894821-ce9b6c11b08e"),1,false,4.7,690],
    ["Rajshahi Strawberries","Fruits","Picked at dawn, in Dhaka by lunch. Short season, so we only list what we can sell that day.","400 g",520,449,9,U("1464965911861-746a04b4bca6"),2,true,5.0,210],
    ["Fresh Broccoli","Vegetables","Tight green heads with no yellowing. Roughly two generous servings per pack.","500 g",180,150,24,U("1459411621453-7b03977f4bfc"),3,false,4.6,288],
    ["Free-Range Farm Eggs","Dairy & Eggs","Brown eggs from a Gazipur farm we actually visit. Deep orange yolks, collected daily.","12 pcs",165,150,80,U("1582722872445-44dc5f7e3c8f"),1,true,4.9,1240],
    ["Farm Whole Milk","Dairy & Eggs","Full-cream pasteurised milk, bottled the same morning it leaves the farm.","1 litre",110,null,90,U("1550583724-b2692b85b150"),3,false,4.8,980],
    ["Country Sourdough Loaf","Bakery","A 30-hour ferment and a crust that crackles. Baked at 6am in Banani, sliced on request.","650 g",320,279,14,U("1509440159596-0249088772ff"),2,true,4.9,430],
    ["Sundarban Raw Honey","Pantry","Unheated kholisha honey from licensed mouals. It will crystallise — that is how you know it is real.","500 g",750,649,22,U("1587049352846-4a222e784d38"),4,true,5.0,315],
    ["Chinigura Aromatic Rice","Pantry","The short, fragrant grain polao deserves. Stone-free, sun-dried and double-polished.","5 kg",720,675,35,U("1586201375761-83865001e31c"),4,true,4.8,760],
    ["Norwegian Salmon Fillet","Meat & Fish","Skin-on centre cut, portioned in-store and kept on flaked ice until your rider arrives.","500 g",1450,1290,7,U("1574781330855-d0db8cc6a79c"),2,false,4.9,128],
    ["Sreemangal Arabica Coffee","Beverages","Single-estate beans, roasted in small batches every Tuesday. Notes of cocoa and jaggery.","250 g",680,599,28,U("1559056199-641a0ac8b55e"),2,false,4.8,402],
    ["Sweet Malta Oranges","Fruits","Thin-skinned and heavy for their size — the juicy ones, not the decorative ones.","1 kg",280,245,40,U("1547514701-42782101795e"),3,false,4.6,355],
    ["Gala Apples","Fruits","Crisp, honeyed and un-waxed. About five to six apples per kilo.","1 kg",360,null,32,U("1560806887-1e4cd0b6cbd6"),1,false,4.7,290],
    ["Bogura Carrots","Vegetables","Sweet winter carrots with the tops trimmed, scrubbed but never peeled.","1 kg",90,75,55,U("1598170845058-32b9d6a5da37"),1,false,4.7,610],
    ["Fresh Mozzarella","Dairy & Eggs","Pulled weekly by a small Dhaka creamery. Melts properly, browns beautifully.","200 g",420,380,16,U("1486297678162-eb2a19b0a32d"),2,false,4.8,190],
    ["Cold-Pressed Olive Oil","Pantry","First cold press, peppery finish. A little goes a long way over salads and grilled fish.","500 ml",890,790,20,U("1474979266404-7eaacbcd87c5"),4,false,4.9,240],
    ["Bronze-Cut Penne","Pantry","Rough-textured pasta that actually holds onto sauce. Cooks in ten minutes.","500 g",240,null,48,U("1621996346565-e3dbc646d9a9"),4,false,4.6,330],
    ["Country Chicken","Meat & Fish","Slow-grown deshi chicken, cleaned and cut curry-style. Firmer meat, deeper flavour.","1 kg",520,475,12,U("1587593810167-a84920ea0781"),3,true,4.8,470],
    ["Cardinal Potatoes","Vegetables","The dependable one — holds together in a jhol, crisps up in a bhaji.","2 kg",130,110,70,P(38571553),3,false,4.6,720],
    ["Kagozi Lemons","Fruits","Thin-skinned, intensely fragrant lemons. Twelve will see a household through the week.","12 pcs",120,null,60,U("1590502593747-42a996133562"),1,false,4.7,540],
    ["Baby Spinach","Vegetables","Tender leaves, triple-washed and spun dry. Ready for the pan or the salad bowl.","250 g",90,79,6,U("1576045057995-568f588f82fb"),1,false,4.5,260],
    ["Greek Yogurt","Dairy & Eggs","Strained thick enough to stand a spoon in. Nothing added but culture.","400 g",280,249,26,U("1488477181946-6428a0291777"),2,false,4.8,310],
    ["Roasted Almonds","Pantry","Dry-roasted with sea salt, no oil. Resealable pouch, though it rarely gets resealed.","250 g",560,499,30,U("1508061253366-f7da158b6d46"),4,false,4.7,205],
    ["Jasmine Green Tea","Beverages","Sreemangal leaves scented with real jasmine, not flavouring. About fifty cups a tin.","100 g",320,null,34,U("1564890369478-c89ca6d9cde9"),4,false,4.8,180],
    ["Himsagar Mangoes","Fruits","The king, briefly. Carbide-free and ripened in straw the slow way.","2 kg",650,575,0,U("1553279768-865429fa0078"),3,false,5.0,890],
    ["Mixed Bell Peppers","Vegetables","Red, yellow and green — thick-walled and sweet, ideal for stuffing or stir-fry.","500 g",220,189,19,P(39648022),3,false,4.6,230],
    ["Eco Dish Soap","Household","Plant-based, refillable and genuinely good on grease. One bottle lasts a family a month.","500 ml",260,229,44,U("1583947215259-38e31be8751f"),4,false,4.7,165],
    ["Bamboo Kitchen Tissue","Household","Unbleached bamboo, strong when wet, plastic-free packaging.","6 rolls",340,null,50,U("1585421514738-01798e348b17"),3,false,4.5,142],
    ["Butter Croissants","Bakery","Twenty-seven layers of French butter, proofed overnight and baked before sunrise.","4 pcs",360,319,11,U("1555507036-ab1f4038808a"),2,true,4.9,380],
    ["Wholemeal Sandwich Bread","Bakery","Stone-ground atta, a touch of honey, no improvers. Toasts evenly all week.","800 g",140,null,38,U("1595535873420-a599195b3f4a"),3,false,4.6,450],
    ["Rui Fish Steaks","Meat & Fish","Padma rui cut thick, scales and gills removed, rinsed and chilled within the hour.","1 kg",460,419,15,U("1519708227418-c8fd9a32b7a2"),1,false,4.8,395],
  ];
  const productDocs = rawProducts.map((d, idx) => ({
    id: idx + 1, name: d[0], category: d[1], description: d[2], unit: d[3],
    price: d[4], discountPrice: d[5], stock: d[6], image: d[7], storeId: d[8],
    featured: d[9], rating: d[10], sold: d[11],
  }));
  await Product.insertMany(productDocs);

  await Coupon.insertMany([
    { id: 1, code: "FRESH10", percent: 10, maxDiscount: 200, minOrder: 500, usageLimit: 500, used: 128, expires: "2027-06-30", active: true },
    { id: 2, code: "BASKET15", percent: 15, maxDiscount: 350, minOrder: 1500, usageLimit: 200, used: 44, expires: "2027-03-31", active: true },
    { id: 3, code: "WELCOME5", percent: 5, maxDiscount: 100, minOrder: 0, usageLimit: 1000, used: 312, expires: "2027-12-31", active: true },
  ]);

  const byName = (prefix) => productDocs.find((p) => p.name.startsWith(prefix));
  const history = [
    [6, 1, ["Deshi", "Free-Range", "Bogura", "Rui"], "Delivered", "Paid", "SSLCommerz", 6],
    [6, 2, ["Country Sour", "Hass", "Sreemangal"], "Out for Delivery", "Paid", "SSLCommerz", 0],
    [6, 1, ["Sagor", "Kagozi", "Baby"], "Pending", "Unpaid", "Cash on Delivery", 0],
    [6, 4, ["Chinigura", "Sundarban"], "Delivered", "Paid", "Cash on Delivery", 12],
    [6, 3, ["Himsagar"], "Cancelled", "Unpaid", "Cash on Delivery", 9],
    [7, 1, ["Deshi", "Gala", "Free-Range"], "Processing", "Paid", "SSLCommerz", 0],
    [8, 1, ["Rui", "Bogura", "Deshi"], "Confirmed", "Unpaid", "Cash on Delivery", 1],
    [9, 1, ["Free-Range", "Sagor"], "Delivered", "Paid", "SSLCommerz", 2],
    [10, 2, ["Rajshahi", "Fresh Mozz", "Greek"], "Delivered", "Paid", "SSLCommerz", 1],
    [7, 2, ["Norwegian", "Country Sour"], "Ready for Delivery", "Paid", "SSLCommerz", 0],
    [8, 3, ["Country Chicken", "Cardinal", "Farm Whole"], "Delivered", "Paid", "Cash on Delivery", 3],
    [9, 4, ["Chinigura", "Cold-Pressed", "Roasted"], "Delivered", "Paid", "SSLCommerz", 4],
    [10, 1, ["Deshi", "Baby", "Kagozi"], "Delivered", "Paid", "Cash on Delivery", 5],
    [7, 3, ["Sweet Malta", "Fresh Broccoli"], "Pending", "Unpaid", "Cash on Delivery", 0],
    [8, 4, ["Sundarban", "Jasmine"], "Delivered", "Paid", "SSLCommerz", 7],
    [9, 2, ["Butter", "Sreemangal"], "Delivered", "Paid", "SSLCommerz", 8],
    [10, 3, ["Farm Whole", "Wholemeal", "Cardinal"], "Cancelled", "Failed", "SSLCommerz", 10],
    [7, 1, ["Rui", "Deshi", "Free-Range"], "Delivered", "Paid", "SSLCommerz", 13],
  ];

  const orderDocs = [];
  const txDocs = [];
  let ordNum = 1042;
  history.forEach(([userId, storeId, prefixes, status, payStatus, method, days], idx) => {
    const id = idx + 1;
    const u = userDocs.find((x) => x.id === userId);
    const items = prefixes.map((prefix, i) => {
      const p = byName(prefix);
      return {
        productId: p.id, name: p.name, image: p.image, unit: p.unit,
        storeId: p.storeId, price: p.discountPrice ?? p.price, qty: (i % 2) + 1,
      };
    });
    const subtotal = items.reduce((a, it) => a + it.price * it.qty, 0);
    const delivery = subtotal >= 1500 ? 0 : 60;
    const createdAt = new Date(Date.now() - days * 86400000 - (ordNum % 7) * 3600000);
    const orderNumber = `GB-${ordNum++}`;
    const paymentGroup = uid("PAY");
    orderDocs.push({
      id, orderNumber, paymentGroup, userId, storeId,
      customerName: u.name, phone: u.phone, address: u.address,
      slot: "As soon as possible", items, subtotal, discount: 0, delivery,
      total: subtotal + delivery, coupon: "", paymentMethod: method,
      paymentStatus: payStatus, status, createdAt, updatedAt: createdAt,
    });
    txDocs.push({
      id,
      transactionId:
        method === "SSLCommerz"
          ? `SSL${createdAt.getTime().toString().slice(-10)}${id}`
          : `COD-${orderNumber}`,
      paymentGroup, orderId: id, userId, amount: subtotal + delivery,
      status: payStatus, method, createdAt, updatedAt: createdAt,
    });
  });
  await Order.insertMany(orderDocs);
  await Transaction.insertMany(txDocs);

  await Review.insertMany([
    { id: 1, userId: 6, productId: byName("Deshi").id, rating: 5, comment: "Actually tastes like a tomato. My mother's curry finally tastes like hers again." },
    { id: 2, userId: 7, productId: byName("Deshi").id, rating: 5, comment: "Firm, not a single bruised one in the kilo. Packaged in paper, which I appreciated." },
    { id: 3, userId: 6, productId: byName("Free-Range").id, rating: 5, comment: "The yolks are almost orange. We order two dozen every week now." },
    { id: 4, userId: 10, productId: byName("Country Sour").id, rating: 5, comment: "Still warm when it arrived at 8am. That has never happened with any delivery app." },
    { id: 5, userId: 9, productId: byName("Sundarban").id, rating: 5, comment: "Crystallised in the jar, exactly as promised. Real honey, finally." },
  ]);

  await Promise.all([
    setCounterAtLeast("stores", storeDocs.length),
    setCounterAtLeast("users", userDocs.length),
    setCounterAtLeast("products", productDocs.length),
    setCounterAtLeast("coupons", 3),
    setCounterAtLeast("orders", orderDocs.length),
    setCounterAtLeast("transactions", txDocs.length),
    setCounterAtLeast("reviews", 5),
  ]);

  console.log("[GreenBasket Server] Seed completed (4 stores, 10 users, 32 products, 18 orders).");
  return true;
}
