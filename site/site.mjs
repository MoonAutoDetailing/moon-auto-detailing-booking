// Shared business facts for the marketing site (menu, footer, structured data, llms.txt).
export const ORIGIN = "https://moonautodetailing.com";

export const BUSINESS = {
  name: "Moon Auto Detailing",
  phone: "+1-518-496-3691",
  phoneDisplay: "(518) 496-3691",
  email: "moonautodetailing@gmail.com",
  locality: "Valatie",
  region: "NY",
  postalCode: "12184",
  facebook: "https://www.facebook.com/110582711992598",
  bookingUrl: "/booking/",
  // Handoff hours (confirmed by Darren 2026-12-18): Monday to Friday, 8 am to 6 pm.
  hours: { days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "08:00", closes: "18:00" },
  towns: ["Valatie", "Kinderhook", "Chatham", "Ghent", "Bethlehem", "Delmar", "Selkirk", "Glenmont", "Hudson"],
  county: "Columbia County",
};

export const NAV = [
  { label: "Home", href: "/" },
  {
    label: "Services",
    children: [
      { label: "Interior Details", href: "/interior-details-1" },
      { label: "Exterior Washes", href: "/exterior-washes-1" },
      { label: "Combined Packages", href: "/combined-packages-1" },
      { label: "Paint Correction", href: "/paint-correction" },
      { label: "Maintenance Detailing", href: "/maintenance-detailing" },
    ],
  },
  {
    label: "Service Areas",
    children: [
      { label: "Valatie, NY", href: "/valatie%2C-ny" },
      { label: "Kinderhook, NY", href: "/kinderhook%2C-ny" },
      { label: "Chatham, NY", href: "/chatham%2C-ny" },
      { label: "Ghent, NY", href: "/ghent%2C-ny" },
      { label: "Bethlehem, NY", href: "/bethlehem%2C-ny" },
      { label: "Delmar, NY", href: "/delmar%2C-ny" },
      { label: "Selkirk, NY", href: "/selkirk%2C-ny" },
      { label: "Hudson, NY", href: "/hudson%2C-ny" },
    ],
  },
  { label: "Reviews", href: "/reviews-1" },
  { label: "Book now", href: "/book-now" },
  {
    label: "More",
    children: [
      { label: "Vehicle Sizes", href: "/vehicle-sizes" },
      { label: "About", href: "/about" },
    ],
    // The phone menu lists these two as ordinary items, as GoDaddy's does.
    drawer: [
      { label: "Vehicle Sizes", href: "/vehicle-sizes" },
      { label: "About", href: "/about" },
    ],
  },
];

export const BUSINESS_ID = ORIGIN + "/#business";

export function businessSchema() {
  const b = BUSINESS;
  return {
    "@type": "AutomotiveBusiness",
    "@id": BUSINESS_ID,
    name: b.name,
    description:
      "Mobile auto detailing based in Valatie, NY: interior detailing, exterior washes, full detailing packages, paint correction and maintenance plans at your home or location.",
    url: ORIGIN + "/",
    logo: ORIGIN + "/assets/img/logo-png-512.png",
    image: ORIGIN + "/assets/img/og-corvette-1200.jpg",
    telephone: b.phone,
    email: b.email,
    address: { "@type": "PostalAddress", addressLocality: b.locality, addressRegion: b.region, postalCode: b.postalCode, addressCountry: "US" },
    areaServed: [
      ...b.towns.map((t) => ({ "@type": "City", name: `${t}, NY` })),
      { "@type": "AdministrativeArea", name: "Columbia County, NY" },
      { "@type": "AdministrativeArea", name: "Capital Region, NY" },
    ],
    openingHoursSpecification: [{ "@type": "OpeningHoursSpecification", dayOfWeek: b.hours.days, opens: b.hours.opens, closes: b.hours.closes }],
    sameAs: [b.facebook],
    potentialAction: { "@type": "ReserveAction", target: ORIGIN + b.bookingUrl, name: "Book online" },
  };
}
