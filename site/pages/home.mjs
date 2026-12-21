// Home page: same sections, text and photos as moonautodetailing.com (GoDaddy), in the same order.
import { img, srcset, faq, faqSchema } from "../lib.mjs";
import { ORIGIN, BUSINESS_ID } from "../site.mjs";

const FAQ = [
  ["Do you come to my home or location?", "Yes. Moon Auto Detailing is a mobile detailing business, which means we come to your location for scheduled appointments within our service area."],
  ["What areas do you serve?", "We are based in Valatie and serve customers across the Capital Region and surrounding areas, including Valatie, Kinderhook, Chatham, Ghent, Selkirk, Delmar, Bethlehem, and Columbia County."],
  ["Can I book online?", "Yes. Our booking system makes it easy to choose your service and request an appointment online."],
  ["Do you offer recurring detailing?", "Yes. We offer monthly detailing service for customers who want regular maintenance and a consistently cleaner vehicle."],
];

const SERVICES = [
  ["Interior Detailing", "home-interior", "Interior of a car after an interior detail, with a plastic cover on the steering wheel and a paper floor mat", "Deep interior cleaning for seats, carpets, mats, plastics, cracks, vents, and hard-to-reach areas. Ideal for vehicles with dirt, debris, stains, salt, pet hair, and built-up grime.", "/interior-details-1"],
  ["Exterior Washes", "home-exterior", "Gray BMW covered in foam during a hand exterior wash in a driveway", "Hand-washed exterior cleaning designed to remove road film, dirt, salt, and buildup while improving the look and feel of your vehicle.", "/exterior-washes-1"],
  ["Full Detailing Packages", "home-full", "Moon Auto Detailing mobile trailer and blue canopy set up beside a silver Honda CR-V", "A complete inside-and-out service for drivers who want a more thorough reset, whether the vehicle needs routine care or a deeper cleanup.", "/combined-packages-1"],
  ["Paint Correction", "home-paint", "Black Dodge Charger with glossy paint after paint correction", "Correction services for vehicles that need improved gloss and reduced visible swirl marks or paint defects.", "/paint-correction"],
  ["Maintenance Detailing Service", "home-maintenance", "Clean black wheel with red brake caliper on a Porsche after a maintenance detail", "Recurring maintenance plans for customers who want their vehicle kept consistently clean without having to start from scratch every time.", "/maintenance-detailing"],
];

const TOWNS = [
  ["Valatie, NY", "/valatie%2C-ny"], ["Kinderhook, NY", "/kinderhook%2C-ny"], ["Chatham, NY", "/chatham%2C-ny"], ["Ghent, NY", "/ghent%2C-ny"],
  ["Bethlehem, NY", "/bethlehem%2C-ny"], ["Delmar, NY", "/delmar%2C-ny"], ["Selkirk, NY", "/selkirk%2C-ny"], ["Hudson, NY", "/hudson%2C-ny"],
];

const WHY = [
  ["card-longevity", "Enhanced Vehicle Longevity: regular detailing protects paint, prevents rust, and maintains interior quality, ensuring your vehicle remains in top condition."],
  ["card-deep-cleaned", "Deep Cleaned Interiors: experience a sanitized, fresh, and rejuvenated interior, free of dust, stains, and odors."],
  ["card-resale", "Improved Resale value: a well-maintained car fetches a better price. Impress potential buyers with a vehicle that looks and feels new."],
];

export default {
  path: "/",
  title: "Mobile Auto Detailing in the Capital Region | Moon Auto Detailing",
  description: "Mobile interior detailing, exterior washes, full details, paint correction and maintenance plans at your home. Based in Valatie, NY, serving the Capital Region.",
  preload: `<link rel="preload" as="image" type="image/webp" imagesrcset="${srcset("hero-corvette-wide")}" imagesizes="100vw" media="(min-width: 1024px)">\n<link rel="preload" as="image" type="image/webp" imagesrcset="${srcset("hero-corvette")}" imagesizes="100vw" media="(max-width: 1023px)">\n`,
  schema: [
    { "@type": "WebSite", "@id": ORIGIN + "/#website", url: ORIGIN + "/", name: "Moon Auto Detailing", publisher: { "@id": BUSINESS_ID } },
    faqSchema(FAQ),
  ],
  hero: (bar) => `<header class="hero">
<picture><source media="(min-width: 1024px)" srcset="${srcset("hero-corvette-wide")}" sizes="100vw"><img src="/assets/img/hero-corvette-900.webp" srcset="${srcset("hero-corvette")}" sizes="100vw" width="900" height="1199" alt="Glossy red Chevrolet Corvette after a Moon Auto Detailing detail in a driveway" fetchpriority="high"></picture>
${bar}
<div class="wrap hero-body">
<h1>Mobile Auto Detailing in the Capital Region</h1>
<p class="lead">Interior detailing, exterior washes, full detailing packages, Ceramic Coating and Monthly Maintenance Packages</p>
<div class="ctas"><a class="btn full" href="/booking/">Book Now</a><a class="btn full" href="tel:5184963691">Call Now</a></div>
</div>
</header>`,
  body: `
<section class="sec facts" aria-label="Why Moon Auto Detailing">
<div class="wrap"><div class="grid c2">
<p class="fact">80+ 5-star Google Reviews</p><p class="fact">Mobile Service at Your Home</p>
<p class="fact">Online Booking Available</p><p class="fact">Fully Equipped Mobile Setup</p>
</div></div>
</section>

<section class="sec gray">
<div class="wrap">
<h2 class="sec-title">Why Drivers Choose Mobile Detailing</h2>
<h3 class="lede-title">Professional mobile detailing</h3>
<p class="lede">Professional mobile detailing designed for busy drivers who want a cleaner vehicle without wasting time sitting at a shop.</p>
<div class="grid c3 why-cards">
${WHY.map(([name, alt]) => `<div>${img(name, { alt, sizes: "(min-width: 768px) 339px, 100vw" })}</div>`).join("\n")}
</div>
</div>
</section>

<section class="sec">
<div class="wrap">
<h2 class="sec-title">Mobile Detailing Services We Offer</h2>
<div class="grid c3 svc-grid">
${SERVICES.map(([t, im, alt, d, href]) => `<div class="svc"><h3 class="card-title">${t}</h3>${img(im, { alt, sizes: "(min-width: 768px) 339px, 100vw" })}<div class="text"><p>${d}</p></div><a class="btn" href="${href}">Learn More</a></div>`).join("\n")}
</div>
</div>
</section>

<section class="sec gray">
<div class="wrap">
<h2 class="sec-title">Proudly Serving Drivers Across the Capital Region</h2>
<div class="contact-intro"><h3>Moon Auto Detailing</h3><div class="text"><p>Serving drivers across the Capital Region with mobile detailing services in Bethlehem, Delmar, Selkirk, Glenmont, Valatie, Kinderhook, Chatham, and surrounding communities. Whether you need a one-time interior reset or ongoing maintenance detailing, we bring professional service directly to your driveway.</p></div></div>
</div>
</section>

<section class="sec" aria-label="Service areas">
<div class="wrap"><nav class="towns" aria-label="Service areas">
${TOWNS.map(([t, h]) => `<a class="btn full" href="${h}">${t}</a>`).join("\n")}
</nav></div>
</section>

<section class="sec gray">
<div class="wrap featured">
<h2>What Customers Say</h2>
<div class="text"><p>Drivers across the area trust Moon Auto Detailing for reliable service, strong communication, and noticeable results. Read our 80+ 5-star Google reviews to see why local customers keep coming back.</p></div>
<a class="btn" href="/reviews-1">Read Reviews</a>
</div>
</section>

<section class="sec">
<div class="wrap featured">
<h2>Simple Booking. Real Results. Local Service.</h2>
<div class="text"><p><strong>Our goal is to make professional detailing easy to book and worth paying for. You can review service options, choose the package that fits your vehicle, and schedule your appointment completely online. Whether you need a one-time interior cleanup, regular exterior maintenance, or a full detail, Moon Auto Detailing is designed around convenience and consistent results.</strong></p></div>
<a class="btn" href="/booking/">Book Now</a>
</div>
</section>

<section class="sec gray faq-sec">
<div class="wrap">
<h2 class="sec-title tight">Frequently Asked Questions</h2>
<div class="faq-intro text"><p>Please reach us at <a href="mailto:moonautodetailing@gmail.com">moonautodetailing@gmail.com</a> if you cannot find an answer to your question.</p></div>
${faq(FAQ)}
</div>
</section>
`,
};
