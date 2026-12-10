export type NavItem = {
  label: string;
  href: string;
  icon: string; // remixicon class name
};

export type NavGroup = {
  label: string;
  items: NavItem[];
};

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { label: "Dashboard", href: "/dashboard", icon: "ri-dashboard-2-line" },
      { label: "Orders", href: "/orders", icon: "ri-shopping-bag-3-line" },
      { label: "Contacts", href: "/contacts", icon: "ri-user-heart-line" },
      { label: "Bookings", href: "/bookings", icon: "ri-calendar-check-line" },
      { label: "Support", href: "/support", icon: "ri-customer-service-2-line" },
      { label: "ZooProtocol", href: "/zooprotocol", icon: "ri-heart-pulse-line" },
      { label: "Master Products", href: "/products", icon: "ri-flask-line" },
      { label: "Media", href: "/media", icon: "ri-image-line" },
      { label: "Shipping", href: "/shipping", icon: "ri-ship-2-line" },
      { label: "Payments", href: "/payments", icon: "ri-bank-card-line" },
      { label: "Invoices", href: "/invoices", icon: "ri-file-list-3-line" },
      { label: "Expenses", href: "/expenses", icon: "ri-wallet-3-line" },
      { label: "Affiliates", href: "/affiliates", icon: "ri-award-line" },
      { label: "Wholesale", href: "/wholesale", icon: "ri-store-2-line" },
      { label: "Coupons", href: "/coupons", icon: "ri-price-tag-3-line" },
      { label: "Heroes Discount", href: "/heroes-discount", icon: "ri-medal-line" },
      { label: "Membership", href: "/membership", icon: "ri-vip-crown-2-line" },
      { label: "Verification", href: "/verification", icon: "ri-shield-check-line" },
      { label: "Account Removal", href: "/account-deletion", icon: "ri-user-unfollow-line" },
      { label: "Cold Callers", href: "/cold-callers", icon: "ri-phone-line" },
      { label: "Email", href: "/email-marketing", icon: "ri-mail-send-line" },
      { label: "Promotions", href: "/promotions", icon: "ri-price-tag-3-line" },
    ],
  },
  {
    label: "Growth",
    items: [
      { label: "Analytics", href: "/analytics", icon: "ri-line-chart-line" },
      { label: "Social Analytics", href: "/social-analytics", icon: "ri-bar-chart-grouped-line" },
      { label: "AI Blog Tool", href: "/blog-tool", icon: "ri-article-line" },
      { label: "Reddit Marketing", href: "/reddit-marketing", icon: "ri-reddit-line" },
      { label: "Instagram", href: "/instagram", icon: "ri-instagram-line" },
    ],
  },
  {
    label: "System",
    items: [
      { label: "Users", href: "/users", icon: "ri-team-line" },
      { label: "Tracking & Pixels", href: "/tracking-pixels", icon: "ri-radar-line" },
      { label: "Webhooks", href: "/webhooks", icon: "ri-plug-line" },
      { label: "Settings", href: "/settings", icon: "ri-settings-3-line" },
    ],
  },
];
