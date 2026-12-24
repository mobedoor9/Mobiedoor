import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { SeoManager } from "./seo";
import { ITServicesSection } from "./it-services-section";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowRight, ArrowUp, BadgeCheck, ChevronDown, ChevronLeft, ChevronRight, CircleCheck, CircleHelp,
  Clock3, Facebook, Gamepad2, Headphones, Instagram, Laptop, Leaf, Linkedin, Menu, PackageCheck, Recycle,
  Search, ShieldCheck, Smartphone, Sparkles, SlidersHorizontal, Tablet, Truck, Watch, Wrench, Mail,
  X, Youtube, LogOut, LayoutDashboard, Plus, Trash2, Users, Home as HomeIcon, ShoppingBag, UserRound, type LucideIcon,
} from "lucide-react";
import Cropper, { type Area, type Point } from "react-easy-crop";
import { adminPricesToPaise, discountPercent, formatInr, inrToPaise, paiseToInr } from "./price";
import {
  ALL_DEVICES_CATEGORY, clearShopFilters, displayShopCategory,
  filterShopProducts, productsQuery, readShopFilters, readShopPage, readShopRefinements,
  resolveShopCategory, SHOP_ROUTE, updateShopFilter, updateShopPage, updateShopRefinement,
  type ShopFilters,
} from "./shop-state";
import { ProductDetailContent } from "./product-details";
import { CatalogueCacheStatus, CataloguePageStatus, CataloguePagination, CatalogueSkeletonGrid, CatalogueStatus } from "./catalogue-components";
import { VerifiedBadge } from "./verified-badge";
import { CATEGORY_IMAGES, HERO_IMAGES } from "./config/homepageImages";
import { optimizedProductImageUrl, PRODUCT_IMAGE_FALLBACK } from "./image-url";
import { ApiError, apiRequest, describeApiError, getApiRequestUrl, type ApiEnvelope } from "./api-client";
import {
  buildContactEnquiriesQuery,
  formatContactEnquiryCount,
  getVisibleContactEnquirySelection,
  selectVisibleContactEnquiries,
  toggleVisibleContactEnquiry,
  type ContactEnquirySortOrder,
} from "./admin-contact-inquiries";
import { AdminEnquiryDetails, type AdminEnquiry } from "./admin-enquiry";
import { accountNavigationLabel, CUSTOMER_ACCOUNT_WELCOME } from "./account-display";
import {
  customerPromotionRoles,
  staffAccountActions,
  staffCreationRoles,
  type StaffManagementRole,
} from "./staff-management";
import {
  AUTH_USER_QUERY_KEY,
  authenticationErrorMessage,
  clearAuthenticatedQueryCache,
  clearPrivateDataAfterUnauthorized,
  resolveAuthQueryState,
  runAuthSubmission,
} from "./auth-reliability";
import { AuthStatusUnavailable } from "./auth-status";
import SellMobilePage from "./features/sell-mobile/SellMobilePage";
import AdminSellMobilePage from "./features/sell-mobile/AdminSellMobilePage";
import { SELL_MOBILE_ADMIN_ROUTE, SELL_MOBILE_ROUTE } from "./features/sell-mobile/routes";
import { RepairBookingPage } from "./repair-booking";
import { RepairBookingsPanel } from "./repair-admin";
import {
  catalogueRetryCount,
  catalogueRetryDelay,
  fetchAllCatalogueProducts,
  readCatalogueInitialData,
} from "./catalogue-service";
import "./styles.css";
import { OFFICIAL_SOCIAL_LINKS } from "./social-links";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
      staleTime: 30_000,
    },
    mutations: {
      retry: false,
    },
  },
});
export type Product = {
  id: string; name: string; slug: string; sku?: string; brand: string; model: string;
  description: string; priceInPaise: number; originalPriceInPaise?: number | null;
  condition: "LIKE_NEW" | "EXCELLENT" | "GOOD" | "FAIR"; category: string;
  stockQuantity: number; warrantyMonths?: number; imageUrls: string[]; specifications?: unknown; availability?: "IN_STOCK" | "LOW_STOCK" | "OUT_OF_STOCK"; isPublished?: boolean;
};

type AuthUser = { id: string; name: string; email: string; role: "FOUNDER" | "ADMIN" | "STAFF" | "CUSTOMER" };

function useAuthUserQuery() {
  return useQuery<AuthUser>({
    queryKey: AUTH_USER_QUERY_KEY,
    queryFn: ({ signal }) => apiRequest<AuthUser>("/auth/me", { signal }).then(result => result.data),
    retry: false,
  });
}

function AuthUnavailable({ onRetry }: { onRetry: () => void }) {
  return <div className="admin-loading" role="alert">
    <p>Your account status could not be verified. Your session has not been signed out.</p>
    <button className="button primary" type="button" onClick={onRetry}>Try again</button>
  </div>;
}

function AuthVerificationNotice({ onRetry }: { onRetry: () => void }) {
  return <div className="form-status" role="status">
    <span>Your session could not be rechecked. You can continue with the information already loaded.</span>
    <button className="small-action" type="button" onClick={onRetry}>Try again</button>
  </div>;
}

function createCroppedImage(source: string, crop: Area | undefined, rotation: number) {
  return new Promise<Blob>((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      if (!context) { reject(new Error("Your browser cannot prepare this image.")); return; }
      const radians = rotation * Math.PI / 180;
      const boundingWidth = Math.abs(Math.cos(radians) * image.width) + Math.abs(Math.sin(radians) * image.height);
      const boundingHeight = Math.abs(Math.sin(radians) * image.width) + Math.abs(Math.cos(radians) * image.height);
      canvas.width = boundingWidth;
      canvas.height = boundingHeight;
      context.translate(boundingWidth / 2, boundingHeight / 2);
      context.rotate(radians);
      context.drawImage(image, -image.width / 2, -image.height / 2);
      const cropped = document.createElement("canvas");
      const activeCrop = crop ?? { x: 0, y: 0, width: image.width, height: image.height };
      cropped.width = activeCrop.width;
      cropped.height = activeCrop.height;
      cropped.getContext("2d")?.drawImage(canvas, activeCrop.x, activeCrop.y, activeCrop.width, activeCrop.height, 0, 0, activeCrop.width, activeCrop.height);
      cropped.toBlob(blob => blob ? resolve(blob) : reject(new Error("The cropped image could not be prepared.")), "image/jpeg", 0.9);
    };
    image.onerror = () => reject(new Error("The selected image could not be read."));
    image.src = source;
  });
}

const shopCategories: Array<{ value: string; label: string; icon: LucideIcon }> = [
  { value: "mobiles", label: "Mobiles", icon: Smartphone },
  { value: "laptops", label: "laptops", icon: Laptop },
  { value: "tablets", label: "Tablets", icon: Tablet },
  { value: "smartwatches", label: "Smartwatches", icon: Watch },
  { value: "accessories", label: "Accessories", icon: Headphones },
  { value: "gaming", label: "Gaming Devices", icon: Gamepad2 },
];

const homepageCategories = shopCategories.slice(0, 5);

function Logo() {
  return <Link to="/" className="brand" aria-label="Mobedoor home"><img className="brand-image" src="/brand/mobiedoor-logo.png" alt="Mobedoor" width="1222" height="687" decoding="async" /></Link>;
}

function FallbackImage({ src, alt, className = "", loading = "lazy", style, fetchPriority }: {
  src?: string;
  alt: string;
  className?: string;
  loading?: "eager" | "lazy";
  style?: React.CSSProperties;
  fetchPriority?: "high" | "low" | "auto";
}) {
  const optimizedSrc = optimizedProductImageUrl(src);
  const [failedSrc, setFailedSrc] = useState<string>();
  const [usedFallback, setUsedFallback] = useState(false);
  const fallbackDueToMissingSource = !optimizedSrc;
  const renderedSrc = usedFallback || fallbackDueToMissingSource ? PRODUCT_IMAGE_FALLBACK : failedSrc === src ? "" : optimizedSrc;
  if (!renderedSrc) {
    return <div className={`image-fallback ${className}`} style={style} role="img" aria-label={alt}><PackageCheck size={28} /><span>Product image unavailable</span></div>;
  }
  return <img className={className} src={renderedSrc} alt={alt} loading={loading} {...{ fetchpriority: fetchPriority }} decoding="async" style={style} onError={() => {
    if (!usedFallback && !fallbackDueToMissingSource) setUsedFallback(true);
    else setFailedSrc(src);
  }} />;
}

function RefurbishmentVisual({ className = "" }: { className?: string }) {
  return <div className={`refurbishment-visual ${className}`} role="img" aria-label="Mobedoor technician inspecting a refurbished device"><div className="visual-device"><div className="visual-screen"><PackageCheck size={34} /><span>Verified</span></div><div className="visual-port" /></div><div className="visual-tools"><Wrench size={24} /><ShieldCheck size={24} /><span>Tested with care</span></div><span className="visual-caption">Mobedoor refurbishment workspace</span></div>;
}

function categoryHref(value: string, categories: string[]) {
  const resolved = resolveShopCategory(value, categories);
  return `${SHOP_ROUTE}?category=${encodeURIComponent(resolved)}`;
}

function CategoryCard({ category, categories }: { category: typeof shopCategories[number]; categories: string[] }) {
  const artwork = CATEGORY_IMAGES[category.value];
  return <Link className="category-card category-nav-card" to={categoryHref(category.value, categories)} aria-label={`Shop ${category.label}`}>
    <span className="category-artwork"><img
      className="category-photo"
      src={artwork.src}
      alt={artwork.alt}
      loading="lazy"
      decoding="async"
      style={{ objectPosition: artwork.objectPosition }}
    /></span>
    <h3>{category.label}</h3>
    <ArrowRight className="category-nav-arrow" size={16} aria-hidden="true" />
  </Link>;
}

function ShopByCategory() {
  const { data: categories = [] } = useQuery<string[]>({
    queryKey: ["categories"],
    queryFn: () => apiRequest<string[]>("/categories").then(result => result.data),
  });
  return <section className="section shop-category-section category-nav-section">
    <div className="container">
      <SectionHeading eyebrow="Find your next device" title="Shop by category" />
      <div className="category-grid category-nav-grid">
        {homepageCategories.map(category => <CategoryCard category={category} categories={categories} key={category.value} />)}
      </div>
    </div>
  </section>;
}

function FooterContactLink() {
  return <a className="footer-contact-link" href="mailto:office@mobedoor.com"><Mail size={16} aria-hidden="true" /><span>office@mobedoor.com</span><ArrowRight size={15} aria-hidden="true" /></a>;
}

function Header() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const { data: categories = [] } = useQuery<string[]>({
    queryKey: ["categories"],
    queryFn: () => apiRequest<string[]>("/categories").then(result => result.data),
  });
  const me = useAuthUserQuery();
  const authState = resolveAuthQueryState(me);
  const logout = useMutation({ mutationFn: () => apiRequest<null>("/auth/logout", { method: "POST" }), onSuccess: () => { clearAuthenticatedQueryCache(queryClient); navigate("/", { replace: true }); } });
  const links = [["Home", "/"]];
  useEffect(() => {
    if (authState.status === "unauthenticated") clearPrivateDataAfterUnauthorized(me.error, queryClient);
  }, [authState.status, me.error]);
  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [open]);
  const submitSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = search.trim();
    navigate(`${SHOP_ROUTE}${query ? `?search=${encodeURIComponent(query)}` : ""}`);
    setOpen(false);
  };
  return <header className="site-header"><div className="container nav-wrap"><Logo />
    <nav id="primary-navigation" className={`main-nav ${open ? "is-open" : ""}`} aria-label="Primary navigation">
      {links.map(([label, path]) => <NavLink key={path} to={path} onClick={() => setOpen(false)} className={({ isActive }) => isActive ? "active" : ""}>{label}</NavLink>)}
      <div className="nav-shop">
        <NavLink to={SHOP_ROUTE} onClick={() => setOpen(false)} className={({ isActive }) => isActive ? "active nav-shop-link" : "nav-shop-link"}>Shop devices <ChevronDown size={15} aria-hidden="true" /></NavLink>
        <div className="mega-menu" aria-label="Shop device categories">
          {shopCategories.map(category => {
            const Icon = category.icon;
            return <Link key={category.value} to={categoryHref(category.value, categories)} onClick={() => setOpen(false)}><Icon size={18} /><span>{category.label}</span><ArrowRight size={14} /></Link>;
          })}
        </div>
      </div>
      <div className="mobile-category-links" aria-label="Shop by device category">
        <span className="mobile-category-heading">Shop by category</span>
        {shopCategories.map(({ value, label }) => <Link key={value} to={categoryHref(value, categories)} onClick={() => setOpen(false)}>{label}<ArrowRight size={14} aria-hidden="true" /></Link>)}
      </div>
      <form className="nav-search" role="search" onSubmit={submitSearch}><Search size={16} aria-hidden="true" /><input value={search} onChange={event => setSearch(event.target.value)} aria-label="Search devices" placeholder="Search devices" /><button type="submit" aria-label="Submit device search"><ArrowRight size={15} /></button></form>
      <Link className="nav-cta" to="/trade-in" onClick={() => setOpen(false)}>Trade in <ArrowRight size={15} /></Link>
      {authState.status === "authenticated" ? <><Link className="nav-account" to={authState.user.role === "CUSTOMER" ? "/account" : authState.user.role === "STAFF" ? "/staff" : "/admin"} onClick={() => setOpen(false)}>{accountNavigationLabel(authState.user.role, authState.user.name)} <LayoutDashboard size={15} /></Link><button className="nav-logout" type="button" onClick={() => logout.mutate()} disabled={logout.isPending}>{logout.isPending ? "Signing out..." : "Logout"}</button></> : authState.status === "unavailable" ? <AuthStatusUnavailable isRetrying={me.isFetching} onRetry={() => { void me.refetch(); }} /> : authState.status === "unauthenticated" ? <><Link className="nav-auth" to="/login" onClick={() => setOpen(false)}>Sign In</Link><Link className="nav-cta" to="/register" onClick={() => setOpen(false)}>Register <ArrowRight size={15} /></Link></> : null}
    </nav>
    <button className="menu-toggle" type="button" aria-controls="primary-navigation" aria-expanded={open} onClick={() => setOpen(!open)} aria-label={open ? "Close menu" : "Open menu"}>{open ? <X /> : <Menu />}</button>
  </div></header>;
}

function Footer() {
  return <footer className="footer"><div className="container footer-grid">
    <div><Logo /><p className="footer-intro">Refurbished devices, clear listing details, and a second life for good technology.</p><div className="socials"><a href={OFFICIAL_SOCIAL_LINKS.instagram.href} target={OFFICIAL_SOCIAL_LINKS.instagram.target} rel={OFFICIAL_SOCIAL_LINKS.instagram.rel} aria-label="Instagram"><Instagram size={17} /></a><a href={OFFICIAL_SOCIAL_LINKS.linkedin.href} target={OFFICIAL_SOCIAL_LINKS.linkedin.target} rel={OFFICIAL_SOCIAL_LINKS.linkedin.rel} aria-label="LinkedIn"><Linkedin size={17} /></a><a href="https://youtube.com" aria-label="YouTube"><Youtube size={17} /></a><a href="https://facebook.com" aria-label="Facebook"><Facebook size={17} /></a></div></div>
    <div><h3>Explore</h3><Link to="/about">Our story</Link><Link to="/services">What we do</Link><Link to={SHOP_ROUTE}>Shop devices</Link><Link to="/how-it-works">How it works</Link></div>
    <div><h3>Support</h3><Link to="/contact">Contact us</Link><Link to="/sell-mobile">Sell your mobile</Link><Link to="/trade-in">Trade in a device</Link><Link to="/partnership">Partner with Mobedoor</Link></div>
    <div><h3>Stay in the loop</h3><p className="footer-small">Newsletter signup is not configured yet. For device or order questions, contact our team.</p><FooterContactLink /></div>
  </div><div className="container footer-bottom"><span>© 2026 Mobedoor Technologies. Built for a better tomorrow.</span><span>Privacy &nbsp;·&nbsp; Terms</span></div></footer>;
}

function BackToTop() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const updateVisibility = () => setVisible(window.scrollY > 600);
    updateVisibility();
    window.addEventListener("scroll", updateVisibility, { passive: true });
    return () => window.removeEventListener("scroll", updateVisibility);
  }, []);
  return visible ? <button className="back-to-top" type="button" aria-label="Back to top" onClick={() => window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })}><ArrowUp size={19} /></button> : null;
}

function useVisualCardReveal() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const selector = [
      ".category-card",
      ".category-nav-card",
      ".product-card",
      ".deal-product-art",
      ".budget-card",
      ".brand-discovery-card",
      ".home-promo-card",
      ".best-selling-card",
    ].join(",");

    const observed = new WeakSet<Element>();
    let observer: IntersectionObserver | null = null;

    const revealCards = () => {
      document.querySelectorAll(selector).forEach((card, index) => {
        if (card.closest(".hero")) return;
        if (card.closest(".catalogue-page")) return;
        if (!(card instanceof HTMLElement)) return;
        if (!card.classList.contains("visual-card-reveal")) {
          card.classList.add("visual-card-reveal");
          const siblings = card.parentElement?.querySelectorAll(selector);
          const siblingIndex = siblings ? Array.from(siblings).indexOf(card) : index;
          card.style.setProperty("--reveal-delay", `${Math.min(Math.max(siblingIndex, 0), 5) * 70}ms`);
        }
        if (!observed.has(card) && observer) {
          observed.add(card);
          observer.observe(card);
        }
      });
    };

    observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-revealed");
        observer?.unobserve(entry.target);
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -4% 0px" });

    revealCards();
    const mutationObserver = new MutationObserver(revealCards);
    mutationObserver.observe(document.body, { childList: true, subtree: true });

    return () => {
      mutationObserver.disconnect();
      observer?.disconnect();
    };
  }, []);
}

function MobileFloatingNavigation() {
  const items = [
    { label: "Home", to: "/", icon: HomeIcon, end: true },
    { label: "Buy", to: "/devices", icon: ShoppingBag },
    { label: "Sell", to: "/sell-mobile", icon: Smartphone },
    { label: "Repair", to: "/repair-booking", icon: Wrench },
    { label: "Profile", to: "/account", icon: UserRound },
  ];
  return (
    <nav className="mobile-floating-nav" aria-label="Mobile navigation">
      {items.map(({ label, to, icon: Icon, end }) => (
        <NavLink key={label} to={to} end={end} className={({ isActive }) => isActive ? "active" : ""}>
          <Icon size={20} aria-hidden="true" />
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  );
}

function Layout({ children }: { children: React.ReactNode }) {
  useVisualCardReveal();
  return <><Header /><main>{children}</main><Footer /><BackToTop /><MobileFloatingNavigation /></>;
}
function SectionHeading({ eyebrow, title, text, action, id }: { eyebrow: string; title: string; text?: string; action?: React.ReactNode; id?: string }) {
  return <div className="section-heading"><div><p className="eyebrow">{eyebrow}</p><h2 id={id}>{title}</h2>{text && <p className="section-lead">{text}</p>}</div>{action}</div>;
}
function Button({ to, children, variant = "primary" }: { to: string; children: React.ReactNode; variant?: "primary" | "outline" | "text" }) {
  return <Link className={`button ${variant}`} to={to}>{children}<ArrowRight size={16} /></Link>;
}

function ProductCard({ product }: { product: Product }) {
  const inStock = product.stockQuantity > 0;
  const originalPrice = product.originalPriceInPaise ?? 0;
  const savings = originalPrice > product.priceInPaise ? originalPrice - product.priceInPaise : 0;
  return <Link className="product-card" to={`/products/${product.slug}`}>
    <div className="product-image">
      <FallbackImage src={product.imageUrls[0]} alt={product.name} />
      <span className="condition-tag">{product.condition.replaceAll("_", " ")}</span>
    </div>
    <div className="product-info">
      <div className="product-info-copy"><VerifiedBadge /><h3>{product.name}</h3><p>{product.brand} · {product.model}</p></div>
      <div className="product-pricing">
        <strong>{formatInr(product.priceInPaise)}</strong>
        {savings > 0 && <><small className="original-price">{formatInr(originalPrice)}</small><small className="product-savings">Save {formatInr(savings)}</small></>}
        <span className={`product-stock${inStock ? "" : " out-of-stock"}`}>{inStock ? `${product.stockQuantity} in stock` : "Out of stock"}</span>
      </div>
      <span className="product-detail-cta">View details <ArrowRight size={15} aria-hidden="true" /></span>
    </div>
  </Link>;
}

function ProductRail({ title, eyebrow, products, id, viewAllTo = SHOP_ROUTE }: { title: string; eyebrow: string; products: Product[]; id: string; viewAllTo?: string }) {
  const railRef = useRef<HTMLDivElement>(null);
  const [canScrollBack, setCanScrollBack] = useState(false);
  const [canScrollForward, setCanScrollForward] = useState(false);
  const updateScrollState = useCallback(() => {
    const rail = railRef.current;
    if (!rail) return;
    setCanScrollBack(rail.scrollLeft > 0);
    setCanScrollForward(rail.scrollLeft + rail.clientWidth < rail.scrollWidth - 1);
  }, []);
  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    updateScrollState();
    rail.addEventListener("scroll", updateScrollState, { passive: true });
    window.addEventListener("resize", updateScrollState);
    return () => {
      rail.removeEventListener("scroll", updateScrollState);
      window.removeEventListener("resize", updateScrollState);
    };
  }, [products.length, updateScrollState]);
  const scrollRail = (direction: -1 | 1) => {
    const rail = railRef.current;
    if (!rail) return;
    rail.scrollBy({
      left: rail.clientWidth * 0.85 * direction,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  };
  if (products.length === 0) return null;
  return <section id={id} className="section home-shelf featured-section" aria-labelledby={`${id}-title`}>
    <div className="container">
      <SectionHeading id={`${id}-title`} eyebrow={eyebrow} title={title} action={<div className="product-rail-actions">
        <div className="product-rail-controls" role="group" aria-label={`${title} carousel controls`}>
          <button type="button" aria-label={`Previous ${title} products`} aria-controls={`${id}-products`} disabled={!canScrollBack} onClick={() => scrollRail(-1)}><ChevronLeft size={18} /></button>
          <button type="button" aria-label={`Next ${title} products`} aria-controls={`${id}-products`} disabled={!canScrollForward} onClick={() => scrollRail(1)}><ChevronRight size={18} /></button>
        </div>
        <Button to={viewAllTo} variant="text">View all</Button>
      </div>} />
      <div ref={railRef} id={`${id}-products`} className="product-grid featured-grid" role="region" aria-label={`${title} products`} tabIndex={0}>
        {products.map(product => <ProductCard key={product.id} product={product} />)}
      </div>
    </div>
  </section>;
}

function ProductShelfLoading({ title, id }: { title: string; id: string }) {
  return <section id={id} className="section home-shelf featured-section">
    <div className="container">
      <SectionHeading eyebrow="Live catalogue" title={title} />
      <CatalogueSkeletonGrid count={4} />
    </div>
  </section>;
}

function DealsOfTheDay({ products, isLoading = false, isError = false }: { products: Product[]; isLoading?: boolean; isError?: boolean }) {
  const hasDeals = products.length > 0;
  const description = hasDeals
    ? "Explore current listings with original prices on record. Prices and savings below come from the live catalogue."
    : isError
      ? "Deals could not be loaded right now. Browse the catalogue to check current listings."
    : isLoading
      ? "Checking current listings for savings with an original price on record."
      : "No discounted listings are available right now. Browse live devices; savings appear only when an original price is provided.";
  return <>
    <section id="deals" className="section deals-banner-section" aria-labelledby="deals-title">
      <div className={`container deals-banner${hasDeals ? " has-deals" : ""}`}>
        <div className="deals-banner-copy">
          <p className="eyebrow">{hasDeals ? "Real catalogue offers" : isError ? "Catalogue unavailable" : "Live catalogue"}</p>
          <h2 id="deals-title">Deals of the day</h2>
          <p>{description}</p>
          <Button to={hasDeals ? "#deal-products" : SHOP_ROUTE}>{hasDeals ? "Shop deals" : "Browse all devices"}</Button>
        </div>
        <div className="deals-banner-art" aria-hidden="true">
          {hasDeals
            ? products.slice(0, 2).map((product, index) => <div className={`deal-product-art deal-product-art--${index + 1}`} key={product.id}>
              <FallbackImage src={product.imageUrls[0]} alt="" loading="eager" />
            </div>)
            : <img src="/categories/deals-phone.jpg" alt="" loading="lazy" decoding="async" />}
        </div>
      </div>
    </section>
    {hasDeals && <ProductRail id="deal-products" eyebrow="Real listed savings" title="Available deals" products={products} />}
  </>;
}

function OrganizationBanner() {
  return <section className="organization-banner" aria-label="Business laptop enquiry">
    <div className="organization-banner-art organization-banner-art--left" aria-hidden="true">
      <img src={HERO_IMAGES[2].src} alt="" />
    </div>
    <div className="organization-banner-copy">
      <h2>Buying laptops for your organization?</h2>
    </div>
    <div className="organization-banner-art organization-banner-art--right" aria-hidden="true">
      <img src={HERO_IMAGES[2].src} alt="" />
    </div>
    <Link className="organization-banner-cta" to="/contact">Submit Enquiry <ArrowRight size={15} aria-hidden="true" /></Link>
  </section>;
}

const budgetCards = [
  { label: "Under", price: 1500000, tone: "pink", images: [CATEGORY_IMAGES.laptops.src, CATEGORY_IMAGES.mobiles.src], maxPrice: 1500000 },
  { label: "Under", price: 3000000, tone: "yellow", images: [CATEGORY_IMAGES.laptops.src, CATEGORY_IMAGES.mobiles.src, CATEGORY_IMAGES.smartwatches.src], maxPrice: 3000000 },
  { label: "Under", price: 5000000, tone: "cyan", images: [CATEGORY_IMAGES.laptops.src, CATEGORY_IMAGES.mobiles.src, CATEGORY_IMAGES.accessories.src], maxPrice: 5000000 },
  { label: "Above", price: 5000000, tone: "lavender", images: [CATEGORY_IMAGES.laptops.src, CATEGORY_IMAGES.accessories.src, CATEGORY_IMAGES.mobiles.src], minPrice: 5000001 },
];

function ShopByBudget() {
  return <section className="section home-shelf budget-section" aria-labelledby="budget-title">
    <div className="container">
      <SectionHeading id="budget-title" eyebrow="Find your next device" title="Best Selling Devices" />
      <div className="budget-grid">
        {budgetCards.map(({ label, price, tone, images, minPrice, maxPrice }) => {
          const query = new URLSearchParams();
          if (minPrice !== undefined) query.set("minPrice", String(minPrice / 100));
          if (maxPrice !== undefined) query.set("maxPrice", String(maxPrice / 100));
          return <Link className={`budget-card budget-card--${tone}`} to={`${SHOP_ROUTE}?${query}`} key={`${label}-${price}`}>
            <span className="budget-card-copy"><strong>Best Selling Devices</strong><small>{label}</small><b>{formatInr(price)}</b></span>
            <span className="budget-card-images" aria-hidden="true">
              {images.map((image, index) => <img src={image} alt="" key={`${tone}-${index}`} />)}
            </span>
            <span className="budget-card-arrow" aria-hidden="true"><ArrowRight size={17} /></span>
          </Link>;
        })}
      </div>
    </div>
  </section>;
}

function BrandDiscovery({ products }: { products: Product[] }) {
  const brands = [...products.reduce((counts, product) => {
    const key = product.brand.trim().toLocaleLowerCase();
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
      existing.products.push(product);
    } else {
      counts.set(key, { name: product.brand.trim(), count: 1, products: [product] });
    }
    return counts;
  }, new Map<string, { name: string; count: number; products: Product[] }>()).values()]
    .sort((left, right) => left.name.localeCompare(right.name));
  if (brands.length === 0) return null;
  return <section className="section home-shelf brand-discovery" aria-labelledby="brand-discovery-title">
    <div className="container">
      <SectionHeading id="brand-discovery-title" eyebrow="Brands in the live catalogue" title="Shop by brand" />
      <div className={`brand-discovery-grid${brands.length === 1 ? " brand-discovery-grid--single" : ""}`}>
        {brands.map(({ name, count, products: brandProducts }) => {
          const sampleProducts = brands.length === 1 ? brandProducts.filter(product => product.imageUrls[0]).slice(0, 2) : [];
          return <Link className={`brand-discovery-card${brands.length === 1 ? " is-featured" : ""}`} to={`${SHOP_ROUTE}?brand=${encodeURIComponent(name)}`} key={name}>
            <strong className="brand-discovery-wordmark">{name}</strong>
            <small>{count} {count === 1 ? "device" : "devices"} in the catalogue</small>
            <span className="brand-discovery-cta">Explore {name}</span>
            {sampleProducts.length > 0 && <span className="brand-discovery-samples" aria-hidden="true">
              {sampleProducts.map(product => <FallbackImage src={product.imageUrls[0]} alt="" key={product.id} />)}
            </span>}
            <ArrowRight size={17} aria-hidden="true" />
          </Link>;
        })}
      </div>
    </div>
  </section>;
}

function HomeProductShelves() {
  const initialCatalogue = readCatalogueInitialData({ search: "", category: ALL_DEVICES_CATEGORY, sort: "Newest" });
  const { data, isLoading, isError, error, refetch, dataUpdatedAt } = useQuery<ApiEnvelope<Product[]>>({
    queryKey: ["home-catalogue"],
    queryFn: () => fetchAllCatalogueProducts({ search: "", category: ALL_DEVICES_CATEGORY, sort: "Newest" }),
    initialData: initialCatalogue?.data,
    initialDataUpdatedAt: initialCatalogue?.createdAt,
    retry: catalogueRetryCount,
    retryDelay: catalogueRetryDelay,
    staleTime: 60_000,
  });
  if (isLoading) return <>
    <DealsOfTheDay products={[]} isLoading />
    <HomePromotions />
    <HomeBrandOffers />
    <ProductShelfLoading id="new-arrivals" title="Recently added" />
  </>;
  if (!data) return <>
    <DealsOfTheDay products={[]} isError />
    <HomePromotions />
    <HomeBrandOffers />
    <section className="section home-shelf featured-section"><div className="container"><CatalogueStatus
      state="error"
      errorDetails={describeApiError(error)}
      onRetry={() => void refetch()}
    /></div></section>
  </>;

  const products = data.data;
  const catalogueCategories = [...new Set(products.map(product => product.category))];
  const deals = products
    .filter(product => product.stockQuantity > 0 && product.originalPriceInPaise !== null && product.originalPriceInPaise !== undefined && product.originalPriceInPaise > product.priceInPaise)
    .sort((left, right) => discountPercent(right.priceInPaise, right.originalPriceInPaise) - discountPercent(left.priceInPaise, left.originalPriceInPaise))
    .slice(0, 8);
  const categoryShelves = shopCategories.slice(0, 3).map(category => {
    const value = resolveShopCategory(category.value, catalogueCategories);
    return {
      ...category,
      products: products.filter(product => product.category.toLocaleLowerCase() === value.toLocaleLowerCase()).slice(0, 8),
    };
  }).filter(category => category.products.length > 0);

  return <>
    <DealsOfTheDay products={deals} />
    <HomePromotions />
    <HomeBrandOffers />
    {isError && <div className="container"><CatalogueCacheStatus updatedAt={dataUpdatedAt} errorDetails={describeApiError(error)} onRetry={() => void refetch()} /></div>}
    <ProductRail id="new-arrivals" eyebrow="Fresh from the catalogue" title="Recently added" products={products.slice(0, 8)} viewAllTo={`${SHOP_ROUTE}?sort=newest`} />
    {categoryShelves.map(category => <ProductRail
      id={`shelf-${category.value}`}
      eyebrow="Available in the catalogue"
      title={category.label}
      products={category.products}
      viewAllTo={categoryHref(category.value, catalogueCategories)}
      key={category.value}
    />)}
    <BrandDiscovery products={products} />
  </>;
}
function PageIntro({ eyebrow, title, text }: { eyebrow: string; title: string; text: string }) {
  return <section className="page-intro"><div className="container narrow"><p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p className="intro-text">{text}</p></div></section>;
}

const heroPromotions = [
  {
    eyebrow: "A fresh start for your next phone",
    title: "Your next phone is here.",
    image: HERO_IMAGES[0],
    category: "mobiles",
  },
  {
    eyebrow: "Bigger screen, bigger possibilities",
    title: "Your next tablet is here.",
    image: HERO_IMAGES[1],
    category: "tablets",
  },
  {
    eyebrow: "Power that goes where you do",
    title: "Your next laptop is here.",
    image: HERO_IMAGES[2],
    category: "laptops",
  },
];

const availableCities = ["Hyderabad", "Karimnagar"];

function HomeHero() {
  const [activeSlide, setActiveSlide] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const [isInteracting, setIsInteracting] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const pointerStart = useRef<{ id: number; x: number; y: number } | null>(null);
  const { data: categories = [] } = useQuery<string[]>({
    queryKey: ["categories"],
    queryFn: () => apiRequest<string[]>("/categories").then(result => result.data),
  });
  const changeSlide = (direction: number) => setActiveSlide(index => (index + direction + heroPromotions.length) % heroPromotions.length);
  useEffect(() => {
    if (isHovered || isInteracting) return;
    const timer = window.setInterval(() => {
      setActiveSlide(index => (index + 1) % heroPromotions.length);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [isHovered, isInteracting]);
  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.pointerType === "mouse" && event.button !== 0) || (event.target instanceof Element && event.target.closest("a, button"))) return;
    pointerStart.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    setIsInteracting(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerStart.current;
    if (!start || start.id !== event.pointerId) return;
    const offsetX = event.clientX - start.x;
    const offsetY = event.clientY - start.y;
    if (Math.abs(offsetY) > Math.abs(offsetX) && Math.abs(offsetY) > 10) {
      pointerStart.current = null;
      setDragOffset(0);
      setIsInteracting(false);
      return;
    }
    if (Math.abs(offsetX) > 6) setDragOffset(Math.max(-150, Math.min(150, offsetX)));
  };
  const finishPointer = (event: React.PointerEvent<HTMLDivElement>, shouldChangeSlide: boolean) => {
    const start = pointerStart.current;
    if (!start || start.id !== event.pointerId) return;
    const offsetX = event.clientX - start.x;
    pointerStart.current = null;
    setDragOffset(0);
    setIsInteracting(false);
    if (shouldChangeSlide && Math.abs(offsetX) > 48) changeSlide(offsetX < 0 ? 1 : -1);
  };
  const handleCarouselKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      changeSlide(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      changeSlide(1);
    }
  };
  return <section
    className="hero hero-carousel"
    aria-label="Mobedoor featured offers"
    aria-roledescription="carousel"
    tabIndex={0}
    onKeyDown={handleCarouselKeyDown}
    onMouseEnter={() => setIsHovered(true)}
    onMouseLeave={() => setIsHovered(false)}
  >
    <div
      className="hero-carousel-viewport"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={event => finishPointer(event, true)}
      onPointerCancel={event => finishPointer(event, false)}
    >
      <div
        className={`hero-carousel-track${isInteracting ? " is-dragging" : ""}`}
        style={{ transform: `translate3d(calc(${-activeSlide * 100}% + ${dragOffset}px), 0, 0)` }}
      >
        {heroPromotions.map((slide, index) => <div
          className="hero-carousel-slide"
          role="group"
          aria-roledescription="slide"
          aria-label={`${index + 1} of ${heroPromotions.length}`}
          aria-hidden={index !== activeSlide}
          ref={element => element?.toggleAttribute("inert", index !== activeSlide)}
          key={slide.title}
        >
          <div className="container hero-grid">
            <div className="hero-copy" aria-live={index === activeSlide ? "polite" : undefined}>
              <p className="eyebrow light">{slide.eyebrow}</p>
              <p className="hero-availability">
                <span className="hero-availability-live"><span className="hero-availability-dot" aria-hidden="true" />LIVE</span>
                <span className="hero-availability-text">Now available in {availableCities.join(", ")}...</span>
              </p>
              <h1>{slide.title}</h1>
              <div className="hero-actions">
                <Button to={categoryHref(slide.category, categories)}>Shop now</Button>
                <Button to={SHOP_ROUTE} variant="outline">Explore devices</Button>
                <Link className="button hero-sell-mobile-button" to="/sell-mobile">
                  <Smartphone size={17} aria-hidden="true" />
                  <span>Sell Mobile</span>
                  <ArrowRight size={16} aria-hidden="true" />
                </Link>
              </div>
              <div className="hero-proof"><span><CircleCheck size={16} /> Live listings, lower prices</span></div>
            </div>
            <div className="hero-visual">
              <div className="hero-image"><img
                className="hero-product-image"
                loading={index === 0 ? "eager" : "lazy"}
                fetchPriority={index === activeSlide ? "high" : "auto"}
                src={slide.image.src}
                alt={slide.image.alt}
                decoding="async"
                style={{ objectPosition: slide.image.objectPosition }}
              /></div>
            </div>
          </div>
        </div>)}
      </div>
    </div>
    <div className="hero-carousel-controls" role="group" aria-label="Featured banner controls">
      <button type="button" aria-label="Previous banner" onClick={() => changeSlide(-1)}><ChevronLeft size={18} /></button>
      {heroPromotions.map((promotion, index) => <button
        type="button"
        className={`hero-carousel-dot${index === activeSlide ? " active" : ""}`}
        key={promotion.title}
        aria-label={`Show banner ${index + 1}`}
        aria-pressed={index === activeSlide}
        onClick={() => setActiveSlide(index)}
      />)}
      <button type="button" aria-label="Next banner" onClick={() => changeSlide(1)}><ChevronRight size={18} /></button>
    </div>
  </section>;
}

function ServiceHighlights() {
  const highlights: Array<{ title: string; text: string; icon: LucideIcon; to?: string }> = [
    { title: "Mobedoor Verified", text: "Clear condition grades on published listings.", icon: BadgeCheck },
    { title: "Live catalogue details", text: "Compare listed prices and current stock.", icon: PackageCheck },
    { title: "Product support", text: "Ask our team about a device before enquiring.", icon: CircleHelp, to: "/contact" },
    { title: "Trade-in enquiries", text: "Send your device details through our form.", icon: Recycle, to: "/trade-in" },
  ];
  return <section className="service-highlights" aria-label="Mobedoor service highlights"><div className="container service-highlight-grid">
    {highlights.map(({ title, text, icon: Icon, to }) => {
      const content = <><span className="service-highlight-icon"><Icon size={20} aria-hidden="true" /></span><span className="service-highlight-copy"><strong>{title}</strong><small>{text}</small></span></>;
      return to
        ? <Link className="service-highlight" to={to} key={title}>{content}<ArrowRight size={15} aria-hidden="true" /></Link>
        : <div className="service-highlight" key={title}>{content}</div>;
    })}
  </div></section>;
}

function HomePromotions() {
  return <section className="section home-promotions-section" aria-label="More ways to shop Mobedoor">
    <div className="container">
      <div className="home-promo-grid">
        <article className="home-promo-card explore-promo">
          <img src="/categories/laptops-photo.jpg" alt="" loading="lazy" decoding="async" />
          <div><p className="eyebrow">Explore devices</p><h2>Find your next device.</h2><p>Compare current listings, condition grades and stock.</p></div>
          <Link to={SHOP_ROUTE}>Shop devices <ArrowRight size={16} /></Link>
        </article>
        <article className="home-promo-card trade-in-promo">
          <img src="/categories/trade-in-phone.jpg" alt="" loading="lazy" decoding="async" />
          <div><p className="eyebrow">Trade in</p><h2>Give a device a next chapter.</h2><p>Share your device details with the Mobedoor team.</p></div>
          <Link to="/trade-in">Start a trade-in <ArrowRight size={16} /></Link>
        </article>
      </div>
    </div>
  </section>;
}

const bestSellingPromos = [
  {
    title: <>Best Selling<br /><strong>Android Phones</strong></>,
    to: `${SHOP_ROUTE}?category=phones`,
    tone: "android",
    images: ["/assets/promos/best-selling-android-phones.png"],
  },
  {
    title: <>Best Selling<br /><strong>Apple Phones</strong></>,
    to: `${SHOP_ROUTE}?category=phones&brand=Apple`,
    tone: "apple",
    images: ["/assets/promos/best-selling-apple-phones.png"],
  },
];

function BestSellingPromos() {
  return <section className="best-selling-section" aria-label="Best selling phones">
    <div className="container">
      <div className="best-selling-grid">
        {bestSellingPromos.map(({ title, to, tone, images }) => <Link
          className={`best-selling-card best-selling-card--${tone}`}
          to={to}
          aria-label={tone === "android" ? "Shop best selling Android phones" : "Shop best selling Apple phones"}
          key={tone}
        >
          <span className="best-selling-copy"><span>{title}</span></span>
          <span className="best-selling-images" aria-hidden="true">
            {images.map((image, index) => <img src={image} alt="" loading="lazy" decoding="async" key={`${tone}-${index}`} />)}
          </span>
          <span className="best-selling-arrow" aria-hidden="true"><ArrowRight size={17} /></span>
        </Link>)}
      </div>
    </div>
  </section>;
}

function HomeBrandOffers() {
  return <BestSellingPromos />;
}

const brandLogos = [
  { name: "Apple", src: "/brand-logos/apple.svg" },
  { name: "Samsung", src: "/brand-logos/samsung.svg" },
  { name: "vivo", src: "/brand-logos/vivo.svg" },
  { name: "OPPO", src: "/brand-logos/oppo.svg" },
  { name: "Xiaomi", src: "/brand-logos/xiaomi.svg" },
  { name: "OnePlus", src: "/brand-logos/oneplus.svg" },
  { name: "Motorola", src: "/brand-logos/motorola.svg" },
];

function BrandLogoBanner() {
  return <section className="brand-logo-banner" aria-label="Device brands">
    <div className="brand-logo-viewport">
      <div className="brand-logo-track">
        {[false, true].map(isDuplicate => <div
          className="brand-logo-group"
          key={isDuplicate ? "duplicate" : "primary"}
          aria-hidden={isDuplicate}
        >
          {brandLogos.map(brand => <div className="brand-logo" key={brand.name}>
            <img src={brand.src} alt="" />
            <span>{brand.name}</span>
          </div>)}
        </div>)}
      </div>
    </div>
  </section>;
}

function Home() {
  return <>
    <HomeHero />
    <BrandLogoBanner />
    <ShopByCategory />
    <ServiceHighlights />
    <HomeProductShelves />
    <OrganizationBanner />
    <ShopByBudget />
    <Testimonials />
    <HomeFaq />
    <BrandLogoBanner />
  </>;
}

function Testimonials() { return <section className="section testimonial-section"><div className="container"><SectionHeading eyebrow="Customer feedback" title="Reviews, when they’re ready." text="Customer feedback will be shared here once verified." /><div className="review-empty-state"><ShieldCheck size={25} /><p>No verified customer reviews are available yet.</p><Link className="button outline" to="/contact">Contact Mobedoor <ArrowRight size={16} /></Link></div></div></section>; }

const homepageFaqs = [
  { question: "What is Mobedoor?", answer: "Mobedoor helps people find refurbished devices and gives capable technology another useful chapter through its device marketplace and trade-in enquiries." },
  { question: "How can I buy or sell a device on Mobedoor?", answer: "Browse the live catalogue to buy a device and review its listed condition, details, price, and stock. To sell or trade in a device, submit its details through the Trade in form for the team to review." },
  { question: "Are the devices verified before being listed?", answer: "Listings show available condition and product details. The Mobedoor Verified badge identifies listings in the published catalogue; check each product page for the details specific to that device." },
  { question: "How can I contact the Mobedoor support team?", answer: "Send your question through the Contact form, which submits to Mobedoor's existing enquiries service." },
];

function HomeFaq() {
  const [openQuestion, setOpenQuestion] = useState<number | null>(null);
  return <section className="section home-faq-section" aria-labelledby="home-faq-title">
    <div className="container">
      <SectionHeading
        eyebrow="Help and support"
        title="Frequently Asked Questions"
        text="Find answers to common questions about buying, selling, exchanging, and using Mobedoor."
        id="home-faq-title"
      />
      <div className="home-faq-list">
        {homepageFaqs.map(({ question, answer }, index) => {
          const isOpen = openQuestion === index;
          const questionId = `home-faq-question-${index}`;
          const answerId = `home-faq-answer-${index}`;
          return <article className={`home-faq-item${isOpen ? " is-open" : ""}`} key={question}>
            <h3>
              <button
                id={questionId}
                type="button"
                aria-expanded={isOpen}
                aria-controls={answerId}
                onClick={() => setOpenQuestion(isOpen ? null : index)}
              >
                <span>{question}</span>
                <ChevronDown size={18} aria-hidden="true" />
              </button>
            </h3>
            <div
              className={`home-faq-answer${isOpen ? " is-open" : ""}`}
              id={answerId}
              role="region"
              aria-labelledby={questionId}
              aria-hidden={!isOpen}
            >
              <div className="home-faq-answer-inner"><p>{answer}</p></div>
            </div>
          </article>;
        })}
      </div>
      <Link className="home-faq-contact" to="/contact">Still need help? Contact our team <ArrowRight size={16} aria-hidden="true" /></Link>
    </div>
  </section>;
}

function Faq() { const [open, setOpen] = useState<number | null>(0); const items = [["What does Mobedoor Verified mean?", "The badge identifies a product in Mobedoor’s published catalogue. Condition, specifications, price and current availability are shown on its product page; contact our team if you need more detail."], ["Do refurbished devices come with a warranty?", "Warranty information is shown on the individual product page when it is available for that device."], ["How does trade-in work?", "Tell us about your device using our collection request form. Our team reviews the details, gets in touch with an estimate and arranges the next step."], ["Where do you deliver?", "Please contact our team to confirm delivery availability for your location."]]; return <section className="section faq-section"><div className="container faq-grid"><div><p className="eyebrow">Questions, answered</p><h2>Clarity is part of the service.</h2><p className="section-lead">Still curious? Our team is happy to help.</p><Button to="/contact" variant="text">Talk to our team</Button></div><div className="faq-list">{items.map(([question, answer], i) => <div className={`faq-item ${open === i ? "open" : ""}`} key={question}><button onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}><span>{question}</span><ChevronDown size={18} /></button>{open === i && <p>{answer}</p>}</div>)}</div></div></section>; }

function About() { return <><PageIntro eyebrow="Our story" title="Making better technology easier to choose." text="Mobedoor exists to make the circular economy feel simple, trustworthy and genuinely useful — starting with the devices we rely on every day." /><section className="section"><div className="container split-section about-split"><div className="split-copy"><p className="eyebrow">A practical kind of optimism</p><h2>There is more life in good technology.</h2><p>India is full of capable devices that are underused, overlooked or discarded too soon. We bring the right people and processes together to give that technology a meaningful second chapter.</p><p>That means reliable devices at fairer prices, better access outside the biggest cities, and fewer resources spent making things we already have.</p><Button to="/services">What we do</Button></div><RefurbishmentVisual className="section-image tall" /></div></section><section className="dark-section"><div className="container values"><p className="eyebrow light">What guides us</p><h2>Trust is built in the details.</h2><div className="value-grid">{[["01", "Be transparent", "Clear condition, clear pricing, clear expectations. Always."], ["02", "Do the work properly", "Quality is not a label we add at the end. It is the process."], ["03", "Keep it moving", "Every device in circulation is a small, practical step forward."]].map(([number, title, text]) => <div key={number}><span>{number}</span><h3>{title}</h3><p>{text}</p></div>)}</div></div></section></>; }

const serviceSteps: Array<{ num: string; title: string; text: string; icon: LucideIcon }> = [
  { num: "01", title: "Collect", text: "We make it easy for individuals, retailers and businesses to put good devices back into circulation.", icon: Recycle },
  { num: "02", title: "Diagnose", text: "Each device is assessed across the details that matter: performance, battery, display, cameras, audio and connectivity.", icon: Search },
  { num: "03", title: "Restore", text: "Our technicians clean, repair and prepare every device with a focus on reliability, not just appearance.", icon: Wrench },
  { num: "04", title: "Redistribute", text: "We match verified technology with people who value quality, access and a smarter way to buy.", icon: Truck },
];
function Services() {
  return <>
    <PageIntro
      eyebrow="What we do"
      title="The full journey of a better device."
      text="From first inspection to the moment it reaches a new owner, we combine thoughtful operations with genuine technical care."
    />
    <section className="section">
      <div className="container service-list">
        {serviceSteps.map(({ num, title, text, icon: Icon }) => <article className="service-row" key={num}>
          <span className="service-number">{num}</span>
          <div className="service-row-icon"><Icon size={25} /></div>
          <div><h2>{title}</h2><p>{text}</p></div>
          <ChevronRight className="row-arrow" />
        </article>)}
      </div>
    </section>
    <ITServicesSection />
    <section className="cta-band">
      <div className="container cta-band-inner">
        <div>
          <p className="eyebrow light">Ready to make a difference?</p>
          <h2>Let’s keep good technology moving.</h2>
        </div>
        <Button to="/contact" variant="outline">Start a conversation</Button>
      </div>
    </section>
  </>;
}

function Products() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const { data: categoryData = [] } = useQuery<string[]>({ queryKey: ["categories"], queryFn: () => apiRequest<string[]>("/categories").then(result => result.data) });
  const { search, category, sort } = readShopFilters(searchParams, categoryData ?? []);
  const refinements = readShopRefinements(searchParams);
  const page = readShopPage(searchParams);
  const updateFilter = (key: "search" | "category" | "sort", value: string) => {
    setSearchParams(updateShopFilter(searchParams, key, value), { replace: true });
  };
  const updateRefinement = (key: "brand" | "minPrice" | "maxPrice" | "condition" | "availability", value: string) => {
    setSearchParams(updateShopRefinement(searchParams, key, value), { replace: true });
  };
  const initialCatalogue = readCatalogueInitialData({ search, category, sort });
  const { data, dataUpdatedAt, isLoading, isFetching, isError, error, refetch } = useQuery<ApiEnvelope<Product[]>>({
    queryKey: ["products", search, category, sort],
    queryFn: () => fetchAllCatalogueProducts({ search, category, sort }),
    initialData: initialCatalogue?.data,
    initialDataUpdatedAt: initialCatalogue?.createdAt,
    retry: catalogueRetryCount,
    retryDelay: catalogueRetryDelay,
    staleTime: 60_000,
  });
  const allProducts = data?.data ?? [];
  const filteredProducts = filterShopProducts(allProducts, refinements);
  const pageSize = 12;
  const totalPages = Math.ceil(filteredProducts.length / pageSize);
  useEffect(() => {
    if (!data) return;
    if (totalPages === 0 && page !== 1) setSearchParams(updateShopPage(searchParams, 1), { replace: true });
    else if (totalPages > 0 && page > totalPages) setSearchParams(updateShopPage(searchParams, totalPages), { replace: true });
  }, [data, page, searchParams, setSearchParams, totalPages]);
  const products = filteredProducts.slice((page - 1) * pageSize, page * pageSize);
  const brands = [ ...new Set(allProducts.map(product => product.brand)) ].sort((left, right) => left.localeCompare(right));
  const hasFilters = Boolean(search.trim()
    || category !== ALL_DEVICES_CATEGORY
    || sort !== "Featured"
    || refinements.brand
    || refinements.minPrice !== null
    || refinements.maxPrice !== null
    || refinements.condition
    || refinements.availability);
  const clearFilters = () => setSearchParams(clearShopFilters(searchParams), { replace: true });
  const selectedCategory = (value: string) => category === resolveShopCategory(value, categoryData);
  const visibleStart = filteredProducts.length === 0 ? 0 : (page - 1) * pageSize + 1;
  const visibleEnd = Math.min(page * pageSize, filteredProducts.length);

  return <>
    <section className="catalogue-hero"><div className="container"><p className="eyebrow">Mobedoor catalogue</p><h1>Find your next device.</h1><p>Browse live listings and compare the details that matter.</p></div></section>
    <section className="section catalogue-page">
      <div className="container">
        <nav className="catalogue-categories" aria-label="Browse device categories">
          <button type="button" className={category === ALL_DEVICES_CATEGORY ? "active" : ""} aria-pressed={category === ALL_DEVICES_CATEGORY} onClick={() => updateFilter("category", ALL_DEVICES_CATEGORY)}>All Devices</button>
          {shopCategories.map(({ value, label, icon: Icon }) => <button
            type="button"
            className={selectedCategory(value) ? "active" : ""}
            aria-pressed={selectedCategory(value)}
            onClick={() => updateFilter("category", resolveShopCategory(value, categoryData))}
            key={value}
          ><Icon size={16} aria-hidden="true" />{label}</button>)}
        </nav>
        <div className="catalogue-toolbar">
          <label className="search-field"><Search size={18} aria-hidden="true" /><input value={search} onChange={event => updateFilter("search", event.target.value)} placeholder="Search by brand or model" aria-label="Search products" /><button type="button" className="clear-search" onClick={() => updateFilter("search", "")} disabled={!search} aria-label="Clear search">×</button></label>
          <label className="sort-control"><span>Sort by</span><select aria-label="Sort products" value={sort} onChange={event => updateFilter("sort", event.target.value)}><option>Featured</option><option>Newest</option><option>Price: low to high</option><option>Price: high to low</option></select></label>
          <button className="filter-drawer-toggle" type="button" aria-controls="catalogue-refinements" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}><SlidersHorizontal size={17} /> Filters</button>
        </div>
        <div id="catalogue-refinements" className={`catalogue-refinements${filtersOpen ? " is-open" : ""}`}>
          <label><span>Brand</span><select aria-label="Filter by brand" value={refinements.brand} onChange={event => updateRefinement("brand", event.target.value)}><option value="">All brands</option>{brands.map(brand => <option key={brand} value={brand}>{brand}</option>)}</select></label>
          <div className="price-range-fields"><span>Price range</span><div><label><span className="visually-hidden">Minimum price in rupees</span><input aria-label="Minimum price in rupees" type="number" min="0" step="100" placeholder="Min ₹" value={searchParams.get("minPrice") ?? ""} onChange={event => updateRefinement("minPrice", event.target.value)} /></label><label><span className="visually-hidden">Maximum price in rupees</span><input aria-label="Maximum price in rupees" type="number" min="0" step="100" placeholder="Max ₹" value={searchParams.get("maxPrice") ?? ""} onChange={event => updateRefinement("maxPrice", event.target.value)} /></label></div></div>
          <label><span>Condition</span><select aria-label="Filter by condition" value={refinements.condition} onChange={event => updateRefinement("condition", event.target.value)}><option value="">All conditions</option><option value="LIKE_NEW">Like new</option><option value="EXCELLENT">Excellent</option><option value="GOOD">Good</option><option value="FAIR">Fair</option></select></label>
          <label><span>Availability</span><select aria-label="Filter by availability" value={refinements.availability} onChange={event => updateRefinement("availability", event.target.value)}><option value="">Any availability</option><option value="in-stock">In stock</option><option value="out-of-stock">Out of stock</option></select></label>
          {hasFilters && <button className="clear-all-filters" type="button" onClick={clearFilters}>Clear filters</button>}
        </div>
        {data && !isError && filteredProducts.length > 0 && <p className="product-results-count" role="status">Showing {visibleStart}–{visibleEnd} of {filteredProducts.length} devices</p>}
        <CataloguePageStatus
          isLoading={isLoading}
          isFetching={isFetching}
          isError={isError}
          hasCatalogueData={data !== undefined}
          hasProducts={filteredProducts.length > 0}
          hasFilters={hasFilters}
          updatedAt={dataUpdatedAt}
          errorDetails={describeApiError(error)}
          onRetry={() => void refetch()}
          onClear={clearFilters}
        />
        {data && filteredProducts.length > 0 && <>
          <div className="product-grid api-products">{products.map(product => <ProductCard product={product} key={product.id} />)}</div>
          {totalPages > 1 && <CataloguePagination page={page} totalPages={totalPages} onPrevious={() => setSearchParams(updateShopPage(searchParams, page - 1), { replace: true })} onNext={() => setSearchParams(updateShopPage(searchParams, page + 1), { replace: true })} />}
        </>}
      </div>
    </section>
  </>;
}

function ProductDetails() {
  const { slug } = useParams();
  const { data, isLoading, isError } = useQuery<Product>({ queryKey: ["product", slug], queryFn: () => apiRequest<Product>(`/products/${encodeURIComponent(slug ?? "")}`).then(result => result.data), enabled: Boolean(slug), retry: false });
  if (isLoading) return <section className="section detail-page"><div className="container catalogue-state"><Sparkles size={28} /><h2>Loading device details</h2><p>Checking the latest verified information.</p></div></section>;
  if (isError || !data) return <section className="section detail-page"><div className="container catalogue-state pending"><PackageCheck size={28} /><p className="eyebrow">Product detail</p><h1>We could not find that device.</h1><p>It may no longer be available, or the live catalogue is temporarily unavailable.</p><Button to="/products">Back to collection</Button></div></section>;
  return <ProductDetailContent product={data} />;
}

function FormPage({ type }: { type: "trade" | "partner" | "contact" }) {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const copy = type === "trade" ? { eyebrow: "Give it another life", title: "Trade in your device.", text: "Tell us a little about the technology you no longer need. We’ll review it carefully and come back with the next step.", action: "Request an estimate", endpoint: "/trade-in" } : type === "partner" ? { eyebrow: "For retailers & businesses", title: "Build a more circular business.", text: "Whether you have devices to move or a customer experience to improve, we’d love to understand what you’re building.", action: "Send partnership enquiry", endpoint: "/partnerships" } : { eyebrow: "We’re here to help", title: "Let’s talk.", text: "Questions about a device, a collection or a potential partnership? Leave us a note and our team will get back to you.", action: "Send message", endpoint: "/enquiries" };
  const mutation = useMutation({ mutationFn: (payload: Record<string, string>) => apiRequest<{ id: string }>(copy.endpoint, { method: "POST", body: JSON.stringify(payload) }), onSuccess: () => { setSent(true); setError(""); }, onError: (submissionError: Error) => { setError(submissionError.message); } });
  const submit = (event: React.FormEvent<HTMLFormElement>) => { event.preventDefault(); const values = Object.fromEntries(new FormData(event.currentTarget).entries()) as Record<string, string>; mutation.mutate(values); };
  return <><PageIntro eyebrow={copy.eyebrow} title={copy.title} text={copy.text} /><section className="section form-section"><div className="container form-layout"><div className="form-aside"><div className="service-icon"><CircleCheck size={22} /></div><h2>A considered next step.</h2><p>Your details are sent securely to the Mobedoor team and saved only after the backend confirms receipt.</p><div className="aside-note"><Clock3 size={17} /><span>We typically respond within one business day.</span></div></div><form className="enquiry-form" onSubmit={submit}><div className="form-row"><label>{type === "partner" ? "Company name" : "Your name"}<input name={type === "partner" ? "companyName" : type === "trade" ? "customerName" : "name"} required placeholder={type === "partner" ? "Your company" : "Your full name"} /></label><label>Email address<input name="email" required type="email" placeholder="you@example.com" /></label></div>{type === "partner" && <div className="form-row"><label>Your name<input name="contactName" required placeholder="Contact person" /></label><label>City<input name="city" required placeholder="Where are you based?" /></label></div>}{type === "trade" && <><div className="form-row"><label>City<input name="city" required placeholder="Where are you based?" /></label><label>Device brand<input name="deviceBrand" required placeholder="e.g. Apple, Samsung" /></label></div><div className="form-row"><label>Device model<input name="deviceModel" required placeholder="e.g. iPhone 13" /></label><label>Condition<input name="deviceCondition" required placeholder="e.g. Excellent" /></label></div></>}<label>Phone number<input name="phoneNumber" required type="tel" placeholder="+91 00000 00000" /></label><label>{type === "trade" ? "Tell us about its condition" : "How can we help?"}<textarea name={type === "trade" ? "additionalDescription" : "message"} required rows={5} placeholder={type === "trade" ? "Any details about age, condition or accessories..." : "A little context helps us give you a thoughtful reply..."} /></label><button className="button primary" type="submit" disabled={mutation.isPending}>{mutation.isPending ? "Sending..." : copy.action}<ArrowRight size={16} /></button>{sent && <p className="form-status" role="status">Thanks — your request has been received by Mobedoor.</p>}{error && <p className="form-status form-error" role="alert">{error}</p>}</form></div></section></>; }

function Contact() { return <FormPage type="contact" />; }
function HowItWorks() { const steps: Array<{ title: string; text: string; icon: LucideIcon }> = [{ title: "Collection", text: "We gather capable devices from individuals and partners.", icon: Recycle }, { title: "Diagnostics", text: "We test the details that determine real-world reliability.", icon: Search }, { title: "Refurbishment", text: "We restore what needs attention and prepare it properly.", icon: Wrench }, { title: "Verification", text: "We grade it honestly and stand behind the result.", icon: ShieldCheck }, { title: "Your next chapter", text: "You get better technology, with confidence built in.", icon: Sparkles }]; return <><PageIntro eyebrow="How it works" title="A better device starts with a better process." text="No shortcuts, no mystery. Just a clear path from collection to a device you can rely on." /><section className="section"><div className="container process-grid">{steps.map(({ title, text, icon: Icon }, i) => <div className="process-step" key={title}><span>0{i + 1}</span><div className="service-icon"><Icon size={22} /></div><h2>{title}</h2><p>{text}</p></div>)}</div></section><Faq /></>; }

function Login() {
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const submissionLock = useRef(false);
  const location = useLocation();
  const navigate = useNavigate();
  const sessionMessage = (location.state as { message?: string } | null)?.message;
  const setupStatus = useQuery<{ available: boolean }>({ queryKey: ["setup-status"], queryFn: () => apiRequest<{ available: boolean }>("/auth/setup-status").then(result => result.data), retry: false });
  const mutation = useMutation({
    mutationFn: (payload: { email: string; password: string }) => {
      return apiRequest<AuthUser>("/auth/login", { method: "POST", body: JSON.stringify(payload) });
    },
    retry: false,
    onSuccess: ({ data }) => { clearAuthenticatedQueryCache(queryClient); queryClient.setQueryData(AUTH_USER_QUERY_KEY, data); navigate(data.role === "CUSTOMER" ? "/account" : data.role === "STAFF" ? "/staff" : "/admin", { replace: true }); },
  });
  return <div className="admin-login"><div className="admin-login-card auth-card"><Logo /><p className="eyebrow">Mobedoor account</p><h1>Welcome back.</h1><p className="admin-muted">Sign in to continue to your Mobedoor account.</p>{sessionMessage && <p className="form-status" role="status">{sessionMessage}</p>}<form className="enquiry-form" onSubmit={event => { event.preventDefault(); if (mutation.isPending) return; setError(""); const values = Object.fromEntries(new FormData(event.currentTarget).entries()) as { email: string; password: string }; void runAuthSubmission(submissionLock, () => mutation.mutateAsync(values)).catch(loginError => setError(authenticationErrorMessage(loginError, "login"))); }}><label>Email address<input name="email" type="email" required autoComplete="email" /></label><label>Password<div className="password-field"><input name="password" type={showPassword ? "text" : "password"} required minLength={10} autoComplete="current-password" /><button type="button" className="password-toggle" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? "Hide" : "Show"}</button></div></label><button className="button primary" disabled={mutation.isPending}>{mutation.isPending ? "Signing in..." : "Sign in"}<ArrowRight size={16} /></button><p className="admin-muted">New to Mobedoor? <Link to="/register">Create a customer account</Link>.</p>{setupStatus.data?.available && <p className="admin-muted"><Link to="/setup">Initial administrator setup</Link></p>}{error && <p className="form-status form-error" role="alert">{error}</p>}</form></div></div>;
}

function Register() {
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const submissionLock = useRef(false);
  const mutation = useMutation({ mutationFn: (payload: Record<string, string>) => apiRequest<AuthUser>("/auth/register", { method: "POST", body: JSON.stringify(payload) }), retry: false, onSuccess: ({ data }) => { clearAuthenticatedQueryCache(queryClient); queryClient.setQueryData(AUTH_USER_QUERY_KEY, data); navigate("/account", { replace: true }); } });
  return <div className="admin-login"><div className="admin-login-card auth-card"><Logo /><p className="eyebrow">Join Mobedoor</p><h1>Create your account.</h1><p className="admin-muted">Customer accounts make it easier to follow your Mobedoor journey.</p><form className="enquiry-form" onSubmit={event => { event.preventDefault(); setError(""); const values = Object.fromEntries(new FormData(event.currentTarget).entries()) as Record<string, string>; if (values.password !== values.confirmPassword) { setError("Passwords do not match."); return; } if (mutation.isPending) return; void runAuthSubmission(submissionLock, () => mutation.mutateAsync(values)).catch(registrationError => setError(authenticationErrorMessage(registrationError, "registration"))); }}><label>Name<input name="name" required minLength={2} autoComplete="name" /></label><label>Email address<input name="email" type="email" required autoComplete="email" /></label><label>Password<input name="password" type="password" required minLength={10} autoComplete="new-password" /></label><label>Confirm password<input name="confirmPassword" type="password" required minLength={10} autoComplete="new-password" /></label><button className="button primary" disabled={mutation.isPending}>{mutation.isPending ? "Creating account..." : "Create account"}<ArrowRight size={16} /></button><p className="admin-muted">Already registered? <Link to="/login">Sign in</Link>.</p>{error && <p className="form-status form-error" role="alert">{error}</p>}</form></div></div>;
}

function InitialSetup() {
  const navigate = useNavigate();
  const status = useQuery<{ available: boolean }>({ queryKey: ["setup-status"], queryFn: () => apiRequest<{ available: boolean }>("/auth/setup-status").then(result => result.data), retry: false });
  const [error, setError] = useState("");
  const mutation = useMutation({ mutationFn: (payload: Record<string, string>) => apiRequest<AuthUser>("/auth/setup", { method: "POST", body: JSON.stringify(payload) }), onSuccess: () => navigate("/login", { replace: true, state: { message: "Initial Founder account created. Please sign in." } }), onError: (setupError: Error) => setError(setupError.message) });
  if (status.isLoading) return <div className="admin-loading">Checking setup availability...</div>;
  if (status.isError || !status.data?.available) return <div className="admin-login"><div className="admin-login-card"><Logo /><p className="eyebrow">Administrator setup</p><h1>Setup unavailable.</h1><p className="admin-muted">Initial administrator setup has already been completed or is not enabled.</p><Link className="button primary" to="/login">Back to sign in <ArrowRight size={16} /></Link></div></div>;
  return <div className="admin-login"><div className="admin-login-card"><Logo /><p className="eyebrow">Administrator setup</p><h1>Create the first account.</h1><p className="admin-muted">This one-time flow creates the initial Founder account. The setup secret is verified securely by the backend and is never stored or returned.</p><form className="enquiry-form" onSubmit={event => { event.preventDefault(); setError(""); const values = Object.fromEntries(new FormData(event.currentTarget).entries()) as Record<string, string>; if (values.password !== values.confirmPassword) { setError("Passwords do not match."); return; } mutation.mutate(values); }}><label>Full name<input name="name" required minLength={2} autoComplete="name" /></label><label>Email address<input name="email" type="email" required autoComplete="email" /></label><label>Password<input name="password" type="password" required minLength={10} autoComplete="new-password" /></label><label>Confirm password<input name="confirmPassword" type="password" required minLength={10} autoComplete="new-password" /></label><label>Secure setup verification<input name="setupSecret" type="password" required autoComplete="off" /></label><button className="button primary" disabled={mutation.isPending}>{mutation.isPending ? "Creating account..." : "Create Founder account"}<ArrowRight size={16} /></button>{error && <p className="form-status form-error" role="alert">{error}</p>}</form></div></div>;
}

function Account() {
  const me = useAuthUserQuery();
  const authState = resolveAuthQueryState(me);
  useEffect(() => {
    if (authState.status === "unauthenticated") clearPrivateDataAfterUnauthorized(me.error, queryClient);
  }, [authState.status, me.error]);
  if (authState.status === "loading") return <div className="admin-loading">Checking your session...</div>;
  if (authState.status === "unauthenticated") return <Navigate to="/login" replace />;
  if (authState.status === "unavailable") return <AuthUnavailable onRetry={() => { void me.refetch(); }} />;
  if (authState.user.role !== "CUSTOMER") return <Navigate to="/login" replace />;
  return <Layout>{authState.verificationFailed && <AuthVerificationNotice onRetry={() => { void me.refetch(); }} />}<PageIntro eyebrow="Your account" title={CUSTOMER_ACCOUNT_WELCOME} text="Your Mobedoor customer account is ready. Browse verified devices or get in touch with our team." /><section className="section"><div className="container"><Button to="/products">Shop devices</Button><AccountDeactivation variant="customer" /></div></section></Layout>;
}

type DeleteTarget = { path: string; label: string; bulkEnquiryIds?: string[] };
type DeleteNoticeState = { message: string; error: boolean };

function AccountDeactivation({ variant = "employee" }: { variant?: "customer" | "employee" }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const deactivate = useMutation({
    mutationFn: () => apiRequest<null>("/auth/deactivate", { method: "POST", body: JSON.stringify({ password }) }),
    onSuccess: () => {
      clearAuthenticatedQueryCache(queryClient);
      navigate("/login", { replace: true, state: { message: "Your account has been deactivated." } });
    },
    onError: (reason: Error) => setError(reason.message),
  });
  const panelClass = `account-deactivation-panel${variant === "employee" ? " admin-panel" : " customer-account-deactivation"}`;
  if (!open) return <section className={panelClass}><div><p className="eyebrow">Profile</p><h2>Delete your account</h2><p className="admin-muted">Deactivation revokes your sessions. Inquiry and audit history will be retained.</p></div><button type="button" className="delete-confirm" onClick={() => setOpen(true)}>Delete Account</button></section>;
  return <section className={panelClass}><form className="account-deactivation" onSubmit={event => { event.preventDefault(); setError(""); deactivate.mutate(); }}><h2>Confirm account deactivation</h2><p className="admin-muted">Re-enter your password. This deactivates only your account and retains inquiry and audit history.</p><label>Password<input type="password" required minLength={10} value={password} onChange={event => setPassword(event.target.value)} autoComplete="current-password" /></label><div className="account-deactivation-actions"><button type="button" className="small-action" onClick={() => { setOpen(false); setPassword(""); setError(""); }} disabled={deactivate.isPending}>Cancel</button><button type="submit" className="delete-confirm" disabled={deactivate.isPending}>{deactivate.isPending ? "Deactivating..." : "Confirm deactivation"}</button></div>{error && <p className="form-status form-error" role="alert">{error}</p>}</form></section>;
}

function EmployeeProfile() {
  const me = useAuthUserQuery();
  const authState = resolveAuthQueryState(me);
  useEffect(() => {
    if (authState.status === "unauthenticated") clearPrivateDataAfterUnauthorized(me.error, queryClient);
  }, [authState.status, me.error]);
  if (authState.status === "loading") return <div className="admin-loading">Checking your session...</div>;
  if (authState.status === "unauthenticated") return <Navigate to="/login" replace />;
  if (authState.status === "unavailable") return <AuthUnavailable onRetry={() => { void me.refetch(); }} />;
  if (authState.user.role === "CUSTOMER") return <Navigate to="/account" replace />;
  const dashboardPath = authState.user.role === "STAFF" ? "/staff" : "/admin";
  return <div className="admin-shell"><aside className="admin-sidebar"><Logo /><NavLink to={dashboardPath}>← Back to dashboard</NavLink></aside><main className="admin-main"><div className="admin-topbar"><div><p className="eyebrow">Profile</p><h1>Your profile.</h1></div></div>{authState.verificationFailed && <AuthVerificationNotice onRetry={() => { void me.refetch(); }} />}<section className="admin-panel employee-profile"><p><strong>Name</strong><span>{authState.user.name}</span></p><p><strong>Email</strong><span>{authState.user.email}</span></p><p><strong>Role</strong><span>{authState.user.role}</span></p></section><AccountDeactivation /></main></div>;
}

function DeleteConfirmation({ target, pending, onCancel, onConfirm }: { target: DeleteTarget | null; pending: boolean; onCancel: () => void; onConfirm: () => void }) {
  if (!target) return null;
  return <div className="delete-dialog-backdrop">
    <section className="delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-dialog-title" aria-describedby="delete-dialog-description">
      <button className="delete-dialog-close" type="button" onClick={onCancel} disabled={pending} aria-label="Close confirmation"><X size={18} /></button>
      <span className="delete-dialog-icon"><Trash2 size={20} /></span>
      <h2 id="delete-dialog-title">Confirm deletion</h2>
      <p id="delete-dialog-description">Delete <strong>{target.label}</strong>? This action cannot be undone.</p>
      <div className="delete-dialog-actions">
        <button type="button" className="delete-cancel" onClick={onCancel} disabled={pending} autoFocus>Cancel</button>
        <button type="button" className="delete-confirm" onClick={onConfirm} disabled={pending}>{pending ? "Deleting..." : "Confirm Delete"}</button>
      </div>
    </section>
  </div>;
}

function DeleteNotice({ notice }: { notice: DeleteNoticeState | null }) {
  if (!notice) return null;
  return <p className={`delete-notice${notice.error ? " is-error" : ""}`} role={notice.error ? "alert" : "status"}>
    {notice.error ? <CircleHelp size={16} /> : <CircleCheck size={16} />} {notice.message}
  </p>;
}

function AdminOperations({ canManage, currentRole }: { canManage: boolean; currentRole: StaffManagementRole }) {
  const currentUserId = useAuthUserQuery().data?.id ?? "";
  const queryClient = useQueryClient();
  const [tab, setTab] = useState("enquiries");
  const [status, setStatus] = useState("ALL");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [note, setNote] = useState<Record<string, string>>({});
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleteNotice, setDeleteNotice] = useState<DeleteNoticeState | null>(null);
  const [contactSort, setContactSort] = useState<ContactEnquirySortOrder>("newest");
  const [selectedContactEnquiryIds, setSelectedContactEnquiryIds] = useState<Set<string>>(() => new Set());
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<"csv" | "xlsx" | null>(null);
  const endpoints = { enquiries: "/admin/enquiries", tradeins: "/admin/trade-ins", partnerships: "/admin/partnerships" };
  const [activityAction, setActivityAction] = useState("");
  const [activityUser, setActivityUser] = useState("");
  const [activityFrom, setActivityFrom] = useState("");
  const [activityTo, setActivityTo] = useState("");
  const list = useQuery<AdminEnquiry[]>({
    queryKey: ["admin-list", tab, status, search, page, tab === "enquiries" ? contactSort : "newest"],
    queryFn: () => {
      const query = tab === "enquiries"
        ? buildContactEnquiriesQuery({ status, search, page, sort: contactSort })
        : new URLSearchParams({ ...(status === "ALL" ? {} : { status }), ...(search ? { search } : {}), page: String(page), limit: "8" });
      return apiRequest<AdminEnquiry[]>(`${endpoints[tab as keyof typeof endpoints]}?${query}`).then(result => result.data);
    },
    enabled: tab in endpoints,
  });
  const visibleContactEnquiryIds = tab === "enquiries" ? (list.data ?? []).map(item => item.id) : [];
  const contactSelection = getVisibleContactEnquirySelection(visibleContactEnquiryIds, selectedContactEnquiryIds);
  const selectedVisibleContactEnquiryIds = visibleContactEnquiryIds.filter(id => selectedContactEnquiryIds.has(id));
  useEffect(() => {
    setSelectedContactEnquiryIds(new Set());
    setDeleteTarget(target => target?.bulkEnquiryIds ? null : target);
  }, [tab, status, search, page, contactSort]);
  const update = useMutation({ mutationFn: ({ id, endpoint, value }: { id: string; endpoint: string; value: { status?: string; adminNotes?: string } }) => apiRequest<AdminEnquiry>(`${endpoint}/${id}`, { method: "PATCH", body: JSON.stringify(value) }), onSuccess: () => list.refetch() });
  const inventory = useQuery<Product[]>({ queryKey: ["admin-inventory"], queryFn: () => apiRequest<Product[]>("/admin/products").then(result => result.data), enabled: tab === "inventory" });
  const adjust = useMutation({ mutationFn: ({ id, quantity, reason }: { id: string; quantity: number; reason: string }) => apiRequest<Product>(`/admin/products/${id}/inventory`, { method: "POST", body: JSON.stringify({ quantity, reason }) }), onSuccess: () => inventory.refetch() });
  const history = useQuery<Array<{ id: string; quantity: number; reason: string; createdAt: string; product: { name: string; sku?: string | null }; user: { name: string; role: string } }>>({ queryKey: ["inventory-history"], queryFn: () => apiRequest<Array<{ id: string; quantity: number; reason: string; createdAt: string; product: { name: string; sku?: string | null }; user: { name: string; role: string } }>>("/admin/inventory/history").then(result => result.data), enabled: tab === "history" });
  const activity = useQuery<Array<{ id: string; action: string; entity: string; createdAt: string; user: { name: string; role: string } }>>({ queryKey: ["admin-activity", activityAction, activityUser, activityFrom, activityTo], queryFn: () => apiRequest<Array<{ id: string; action: string; entity: string; createdAt: string; user: { name: string; role: string } }>>(`/admin/activity?${new URLSearchParams({ ...(activityAction ? { action: activityAction } : {}), ...(activityUser ? { userId: activityUser } : {}), ...(activityFrom ? { from: activityFrom } : {}), ...(activityTo ? { to: `${activityTo}T23:59:59` } : {}) })}`).then(result => result.data), enabled: tab === "activity" });
  const staff = useQuery<Array<{ id: string; name: string; email: string; role: StaffManagementRole; isActive: boolean }>>({ queryKey: ["admin-staff"], queryFn: () => apiRequest<Array<{ id: string; name: string; email: string; role: StaffManagementRole; isActive: boolean }>>("/admin/staff").then(result => result.data), enabled: tab === "staff" && canManage });
  const categories = useQuery<Array<{ id: string; name: string; isActive: boolean }>>({ queryKey: ["admin-categories"], queryFn: () => apiRequest<Array<{ id: string; name: string; isActive: boolean }>>("/admin/categories").then(result => result.data), enabled: tab === "categories" });
  const settings = useQuery<Array<{ key: string; value: string }>>({ queryKey: ["admin-settings"], queryFn: () => apiRequest<Array<{ key: string; value: string }>>("/admin/settings").then(result => result.data), enabled: tab === "settings" && canManage });
  const remove = useMutation({
    mutationFn: (target: DeleteTarget) => apiRequest<null | { deletedCount: number }>(target.path, {
      method: "DELETE",
      ...(target.bulkEnquiryIds ? { body: JSON.stringify({ ids: target.bulkEnquiryIds }) } : {}),
    }),
    onSuccess: async (_result, target) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin-list"] }),
        queryClient.invalidateQueries({ queryKey: ["admin-inventory"] }),
        queryClient.invalidateQueries({ queryKey: ["inventory-history"] }),
        queryClient.invalidateQueries({ queryKey: ["admin-activity"] }),
        queryClient.invalidateQueries({ queryKey: ["admin-staff"] }),
        queryClient.invalidateQueries({ queryKey: ["admin-categories"] }),
        queryClient.invalidateQueries({ queryKey: ["admin-settings"] }),
        queryClient.invalidateQueries({ queryKey: ["admin-products"] }),
        queryClient.invalidateQueries({ queryKey: ["admin-dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["products"] }),
      ]);
      const refreshedContactEnquiries = queryClient.getQueryData<AdminEnquiry[]>([
        "admin-list",
        "enquiries",
        status,
        search,
        page,
        contactSort,
      ]);
      if (tab === "enquiries" && page > 1 && refreshedContactEnquiries?.length === 0) {
        setPage(page - 1);
      }
      setDeleteNotice({
        message: target.bulkEnquiryIds
          ? `${formatContactEnquiryCount(target.bulkEnquiryIds.length)} deleted successfully.`
          : `${target.label} deleted successfully.`,
        error: false,
      });
      if (target.bulkEnquiryIds) setSelectedContactEnquiryIds(new Set());
      setDeleteTarget(null);
    },
    onError: async (error: Error, target) => {
      if (target.bulkEnquiryIds && error instanceof ApiError && error.code === "CONTACT_ENQUIRIES_CHANGED") {
        await queryClient.invalidateQueries({ queryKey: ["admin-list", "enquiries"] });
      }
      setDeleteNotice({
        message: error.message || (target.bulkEnquiryIds
          ? "The selected enquiries could not be deleted. No enquiries were deleted; refresh and try again."
          : "The record could not be deleted."),
        error: true,
      });
      setDeleteTarget(null);
    },
  });
  const requestDelete = (path: string, label: string) => {
    setDeleteNotice(null);
    setDeleteTarget({ path, label });
  };
  const tabs = [["enquiries", "Contact"], ...(canManage ? [["repair", "Repair"]] : []), ["tradeins", "Trade-in"], ["partnerships", "Partnerships"], ["inventory", "Inventory"], ["history", "Inventory history"], ["activity", "Activity"], ["categories", "Categories"], ...(canManage ? [["staff", "Staff"], ["settings", "Content"]] : [])];
  const downloadExport = async (format: "csv" | "xlsx") => {
    const queue = tab === "tradeins" ? "trade" : tab === "partnerships" ? "partnership" : "contact";
    const params = new URLSearchParams({ queue, format, ...(status !== "ALL" ? { status } : {}), ...(search ? { search } : {}) });
    setDownloadOpen(false);
    setDeleteNotice(null);
    setExportingFormat(format);
    try {
      const response = await fetch(getApiRequestUrl(`/admin/enquiries/export?${params}`), { credentials: "include" });
      if (!response.ok) {
        let message = `The export failed with HTTP ${response.status}.`;
        try {
          const body = await response.json() as { error?: { message?: string } };
          if (body.error?.message) message = body.error.message;
        } catch {
          message = `The export failed with HTTP ${response.status}; the error response could not be read.`;
        }
        setDeleteNotice({ message, error: true });
        return;
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      const serverFilename = /filename="?([^";]+)"?/i.exec(response.headers.get("content-disposition") ?? "")?.[1];
      anchor.href = objectUrl;
      anchor.download = serverFilename ?? `${queue}-enquiries-${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (reason) {
      setDeleteNotice({ message: reason instanceof Error ? reason.message : "The export could not be created.", error: true });
    } finally {
      setExportingFormat(null);
    }
  };
  return <section className="admin-panel operations-panel">
    <DeleteNotice notice={deleteNotice} />
    <div className="admin-tabs">{tabs.map(([key, label]) => <button type="button" className={tab === key ? "active" : ""} onClick={() => { setTab(key); setPage(1); }} key={key}>{label}</button>)}</div>
    {(tab in endpoints) && <>
      <div className="operations-toolbar">
        <input value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} placeholder="Search name, email or message" />
        <select value={status} onChange={event => { setStatus(event.target.value); setPage(1); }} aria-label="Filter inquiries by status"><option>ALL</option><option>NEW</option><option>IN_PROGRESS</option><option>RESOLVED</option><option>ARCHIVED</option></select>
        {tab === "enquiries" && <label className="contact-enquiry-sort">Date order
          <select value={contactSort} onChange={event => { setContactSort(event.target.value as ContactEnquirySortOrder); setPage(1); }} aria-label="Sort contact enquiries by date">
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
        </label>}
        {canManage && <div className="export-download">
          <button type="button" className="small-action" aria-haspopup="menu" aria-expanded={downloadOpen} aria-controls="admin-export-options" onClick={() => setDownloadOpen(!downloadOpen)}>{exportingFormat ? "Preparing..." : "Download"} <ChevronDown size={14} /></button>
          {downloadOpen && <div id="admin-export-options" className="export-download-menu" role="menu">
            <button type="button" role="menuitem" disabled={exportingFormat !== null} onClick={() => void downloadExport("xlsx")}>Download as Excel (.xlsx)</button>
            <button type="button" role="menuitem" disabled={exportingFormat !== null} onClick={() => void downloadExport("csv")}>Download as CSV (.csv)</button>
          </div>}
        </div>}
      </div>
      {tab === "enquiries" && canManage && <div className="contact-enquiry-bulk-actions">
        <label className="contact-enquiry-select-all">
          <input
            type="checkbox"
            checked={contactSelection.allSelected}
            aria-checked={contactSelection.partiallySelected ? "mixed" : contactSelection.allSelected}
            ref={element => { if (element) element.indeterminate = contactSelection.partiallySelected; }}
            disabled={!visibleContactEnquiryIds.length || remove.isPending}
            onChange={event => setSelectedContactEnquiryIds(selectVisibleContactEnquiries(visibleContactEnquiryIds, event.target.checked))}
          />
          <span>Select all on this page ({visibleContactEnquiryIds.length})</span>
        </label>
        <span className="contact-enquiry-selected-count" aria-live="polite">{contactSelection.selectedCount} selected</span>
        <button
          type="button"
          className="contact-enquiry-delete-selected"
          disabled={!selectedVisibleContactEnquiryIds.length || remove.isPending}
          onClick={() => {
            const ids = [...selectedVisibleContactEnquiryIds];
            if (!ids.length) return;
            setDeleteNotice(null);
            setDeleteTarget({ path: "/admin/enquiries/bulk", label: formatContactEnquiryCount(ids.length), bulkEnquiryIds: ids });
          }}
        >Delete Selected ({contactSelection.selectedCount})</button>
      </div>}
      <div className={`admin-table${tab === "enquiries" ? " contact-enquiry-table" : ""}`}>{list.isLoading ? <p className="admin-muted">Loading requests...</p> : list.isError && tab === "enquiries" ? <div className="admin-empty contact-enquiry-load-error" role="alert">
        <span>Contact enquiries could not be loaded.</span>
        <button type="button" className="small-action" onClick={() => { void list.refetch(); }}>Retry</button>
      </div> : list.data?.length ? list.data.map(item => {
        const label = item.name ?? item.customerName ?? item.companyName ?? "request";
        const categoryLabel = tab === "enquiries" ? "General contact" : tab === "tradeins" ? "Trade-in" : "Partnership";
        const deleteEndpoint = tab === "enquiries" ? "/admin/enquiries" : tab === "tradeins" ? "/admin/trade-ins" : "/admin/partnerships";
        return <div className={`admin-table-row enquiry-row${tab === "enquiries" ? " contact-enquiry-row" : ""}`} key={item.id}>
          {tab === "enquiries" && canManage && <label className="contact-enquiry-row-select" aria-label={`Select ${label}`}>
            <input
              type="checkbox"
              checked={selectedContactEnquiryIds.has(item.id)}
              disabled={remove.isPending}
              onChange={event => setSelectedContactEnquiryIds(current => toggleVisibleContactEnquiry(current, visibleContactEnquiryIds, item.id, event.target.checked))}
            />
          </label>}
          <AdminEnquiryDetails enquiry={item} categoryLabel={categoryLabel} />
          <select value={item.status} onChange={event => update.mutate({ id: item.id, endpoint: endpoints[tab as keyof typeof endpoints], value: { status: event.target.value, adminNotes: item.adminNotes ?? undefined } })}><option>NEW</option><option>IN_PROGRESS</option><option>RESOLVED</option><option>ARCHIVED</option></select>
          <div className="enquiry-note-action"><input value={note[item.id] ?? item.adminNotes ?? ""} onChange={event => setNote({ ...note, [item.id]: event.target.value })} onBlur={event => update.mutate({ id: item.id, endpoint: endpoints[tab as keyof typeof endpoints], value: { adminNotes: event.target.value } })} placeholder="Internal note" />{canManage && <button type="button" className="icon-button delete-action" aria-label={`Delete ${label}`} title="Delete record" disabled={remove.isPending} onClick={() => requestDelete(`${deleteEndpoint}/${item.id}`, label)}><Trash2 size={16} /></button>}</div>
        </div>;
      }) : <div className="admin-empty">No requests match this view.</div>}</div>
      <div className="pagination"><button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button><span>Server page {page}</span><button type="button" disabled={!list.data || list.data.length < 8} onClick={() => setPage(page + 1)}>Next</button></div>
    </>}
    {tab === "repair" && canManage && <RepairBookingsPanel />}
    {tab === "inventory" && <InventoryPanel products={inventory.data ?? []} adjust={adjust.mutate} canManage={canManage} onDelete={product => requestDelete(`/admin/products/${product.id}`, product.name)} />}
    {tab === "history" && <InventoryHistoryPanel history={history.data ?? []} canManage={canManage} onDelete={item => requestDelete(`/admin/inventory/history/${item.id}`, `inventory adjustment for ${item.product.name}`)} />}
    {tab === "activity" && <><div className="operations-toolbar"><input value={activityAction} onChange={event => setActivityAction(event.target.value)} placeholder="Action" /><input value={activityUser} onChange={event => setActivityUser(event.target.value)} placeholder="User ID" /><label>From <input type="date" value={activityFrom} onChange={event => setActivityFrom(event.target.value)} /></label><label>To <input type="date" value={activityTo} onChange={event => setActivityTo(event.target.value)} /></label></div><div className="admin-table">{(activity.data ?? []).map(item => <div className="admin-table-row activity-row" key={item.id}><span><strong>{item.action}</strong><small>{item.entity}</small></span><span>{item.user.name} · {item.user.role}</span><span>{new Date(item.createdAt).toLocaleString("en-IN")}</span>{canManage && <button type="button" className="icon-button delete-action" aria-label={`Delete ${item.action} activity record`} title="Delete activity record" onClick={() => requestDelete(`/admin/activity/${item.id}`, `${item.action} activity record`)}><Trash2 size={16} /></button>}</div>)}</div></>}
    {tab === "staff" && canManage && <StaffPanel staff={staff.data ?? []} currentRole={currentRole} currentUserId={currentUserId} onDelete={user => requestDelete(`/admin/staff/${user.id}`, `${user.role.toLowerCase()} account for ${user.name}`)} />}
    {tab === "categories" && <CategoryPanel categories={categories.data ?? []} canManage={canManage} onDelete={category => requestDelete(`/admin/categories/${category.id}`, `category ${category.name}`)} />}
    {tab === "settings" && canManage && <SettingsPanel settings={settings.data ?? []} onDelete={setting => requestDelete(`/admin/settings/${encodeURIComponent(setting.key)}`, `content setting ${setting.key}`)} />}
    <DeleteConfirmation target={deleteTarget} pending={remove.isPending} onCancel={() => setDeleteTarget(null)} onConfirm={() => { if (deleteTarget) remove.mutate(deleteTarget); }} />
  </section>;
}

function InventoryPanel({ products, adjust, canManage, onDelete }: { products: Product[]; adjust: (input: { id: string; quantity: number; reason: string }) => void; canManage: boolean; onDelete: (product: Product) => void }) {
  return <div className="admin-table"><div className="admin-table-row admin-table-head"><span>Product</span><span>SKU</span><span>Stock</span><span>Availability</span><span>{canManage ? "Adjustment" : "Access"}</span></div>{products.length ? products.map(product => <div className="admin-table-row" key={product.id}><span><strong>{product.name}</strong><small>{product.brand}</small></span><span>{product.sku ?? "—"}</span><span className={product.stockQuantity <= 3 ? "low-stock" : ""}>{product.stockQuantity}</span><span>{product.stockQuantity <= 3 ? "Low stock" : "In stock"}</span><span className="inventory-actions">{canManage ? <><button type="button" className="small-action" onClick={() => { const quantity = Number(window.prompt("Quantity adjustment (use a negative number to remove stock)", "1")); const reason = window.prompt("Reason", "Inventory count") ?? ""; if (Number.isInteger(quantity) && reason.length >= 3) adjust({ id: product.id, quantity, reason }); }}>Adjust</button><button type="button" className="icon-button delete-action" aria-label={`Delete ${product.name}`} title="Delete product" onClick={() => onDelete(product)}><Trash2 size={16} /></button></> : "Read only"}</span></div>) : <div className="admin-empty">No inventory records yet.</div>}</div>;
}

function InventoryHistoryPanel({ history, canManage, onDelete }: { history: Array<{ id: string; quantity: number; reason: string; createdAt: string; product: { name: string; sku?: string | null }; user: { name: string; role: string } }>; canManage: boolean; onDelete: (item: { id: string; product: { name: string } }) => void }) {
  return <div className="admin-table"><div className="admin-table-row admin-table-head"><span>Product</span><span>Adjustment</span><span>User</span><span>Timestamp</span><span>Reason</span></div>{history.length ? history.map(item => <div className="admin-table-row" key={item.id}><span>{item.product.name}<small>{item.product.sku ?? "No SKU"}</small></span><span className={item.quantity < 0 ? "low-stock" : "status-live"}>{item.quantity > 0 ? `+${item.quantity}` : item.quantity}</span><span>{item.user.name} · {item.user.role}</span><span>{new Date(item.createdAt).toLocaleString("en-IN")}</span><span className="history-reason-action"><span>{item.reason}</span>{canManage && <button type="button" className="icon-button delete-action" aria-label={`Delete inventory adjustment for ${item.product.name}`} title="Delete latest adjustment" onClick={() => onDelete(item)}><Trash2 size={16} /></button>}</span></div>) : <div className="admin-empty">No inventory adjustments recorded yet.</div>}</div>;
}

function StaffPanel({ staff, currentRole, currentUserId, onDelete }: { staff: Array<{ id: string; name: string; email: string; role: StaffManagementRole; isActive: boolean }>; currentRole: StaffManagementRole; currentUserId: string; onDelete: (user: { id: string; name: string; role: StaffManagementRole }) => void }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<string | null>(null);
  const [form, setForm] = useState({ name: "", email: "", password: "", role: "STAFF" });
  const [customerSearchInput, setCustomerSearchInput] = useState("");
  const [customerSearch, setCustomerSearch] = useState("");
  const [feedback, setFeedback] = useState<{ message: string; error: boolean } | null>(null);
  const customerRoles = customerPromotionRoles(currentRole);
  const customerAccounts = useQuery<Array<{ id: string; name: string; email: string; role: StaffManagementRole; isActive: boolean }>>({
    queryKey: ["admin-staff-customers", customerSearch],
    queryFn: () => apiRequest<Array<{ id: string; name: string; email: string; role: StaffManagementRole; isActive: boolean }>>(`/admin/staff?${new URLSearchParams({ role: "CUSTOMER", search: customerSearch })}`).then(result => result.data),
    enabled: customerSearch.length >= 2,
  });
  const save = useMutation({
    mutationFn: () => apiRequest(`/admin/staff${editing ? `/${editing}` : ""}`, {
      method: editing ? "PATCH" : "POST",
      body: JSON.stringify({ ...form, ...(editing && !form.password ? { password: undefined } : {}) }),
    }),
    onSuccess: async () => {
      setEditing(null);
      setForm({ name: "", email: "", password: "", role: "STAFF" });
      setFeedback({ message: editing ? "Account updated successfully." : "Account created successfully.", error: false });
      await queryClient.invalidateQueries({ queryKey: ["admin-staff"] });
    },
    onError: (error: Error) => setFeedback({ message: error.message || "The account could not be saved.", error: true }),
  });
  const update = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => apiRequest(`/admin/staff/${id}`, { method: "PATCH", body: JSON.stringify({ isActive }) }),
    onSuccess: async (_result, variables) => {
      setFeedback({ message: `Account ${variables.isActive ? "activated" : "deactivated"} successfully.`, error: false });
      await queryClient.invalidateQueries({ queryKey: ["admin-staff"] });
    },
    onError: (error: Error) => setFeedback({ message: error.message || "The account status could not be updated.", error: true }),
  });
  const promote = useMutation({
    mutationFn: ({ id, role }: { id: string; role: "ADMIN" | "STAFF" }) => apiRequest(`/admin/staff/${id}`, { method: "PATCH", body: JSON.stringify({ role }) }),
    onSuccess: async (_result, variables) => {
      setFeedback({ message: `Customer promoted to ${variables.role} successfully.`, error: false });
      setCustomerSearch("");
      setCustomerSearchInput("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["admin-staff"] }),
        queryClient.invalidateQueries({ queryKey: ["admin-staff-customers"] }),
      ]);
    },
    onError: (error: Error) => setFeedback({ message: error.message || "The customer role could not be updated.", error: true }),
  });
  const roleOptions = new Set<string>(staffCreationRoles(currentRole));
  if (editing && currentRole === "ADMIN" && form.role === "ADMIN") roleOptions.add("ADMIN");
  const editingOwnAccount = editing === currentUserId;
  if (editingOwnAccount) {
    roleOptions.clear();
    roleOptions.add(currentRole);
  }
  return <>
    <form className="operations-toolbar" onSubmit={event => { event.preventDefault(); setFeedback(null); save.mutate(); }}>
      <input value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} placeholder="Full name" required minLength={2} />
      <input value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} placeholder="Email" type="email" required />
      <input value={form.password} onChange={event => setForm({ ...form, password: event.target.value })} placeholder={editing ? "New password (optional)" : "Password (10+ characters)"} type="password" minLength={editing ? 0 : 10} required={!editing} autoComplete="new-password" />
      <select value={form.role} disabled={editingOwnAccount} onChange={event => setForm({ ...form, role: event.target.value })}>{[...roleOptions].map(role => <option key={role}>{role}</option>)}</select>
      <button className="small-action" disabled={save.isPending}>{editing ? "Save changes" : "Create account"}</button>
      {editing && <button type="button" className="small-action" onClick={() => { setEditing(null); setForm({ name: "", email: "", password: "", role: "STAFF" }); }}>Cancel</button>}
    </form>
    {feedback && <p className={`form-status${feedback.error ? " form-error" : ""}`} role={feedback.error ? "alert" : "status"}>{feedback.message}</p>}
    <section className="admin-panel">
      <div className="admin-panel-heading"><div><p className="eyebrow">Customer role management</p><h3>Promote an existing customer</h3></div></div>
      <form className="operations-toolbar" onSubmit={event => { event.preventDefault(); setCustomerSearch(customerSearchInput.trim()); }}>
        <input value={customerSearchInput} onChange={event => setCustomerSearchInput(event.target.value)} placeholder="Search customer name or email" minLength={2} required />
        <button className="small-action">Search</button>
      </form>
      {customerSearch.length < 2 && <p className="admin-muted">Search by at least two characters to find an active customer account.</p>}
      {customerSearch.length >= 2 && customerAccounts.isLoading && <p className="admin-muted">Searching customer accounts...</p>}
      {customerAccounts.isError && <p className="form-status form-error" role="alert">{customerAccounts.error instanceof Error ? customerAccounts.error.message : "Customer accounts could not be loaded."}</p>}
      {customerSearch.length >= 2 && !customerAccounts.isLoading && !customerAccounts.isError && <div className="admin-table">
        {customerAccounts.data?.length ? customerAccounts.data.map(customer => <div className="admin-table-row" key={customer.id}>
          <span><strong>{customer.name}</strong><small>{customer.email}</small></span><span>Customer</span>
          <span className="staff-actions">{customerRoles.map(role => <button key={role} type="button" className="small-action" disabled={promote.isPending} onClick={() => { setFeedback(null); promote.mutate({ id: customer.id, role }); }}>Promote to {role}</button>)}</span>
        </div>) : <div className="admin-empty">No active customer accounts matched this search.</div>}
      </div>}
    </section>
    <div className="admin-table"><div className="admin-table-row admin-table-head"><span>Name</span><span>Email</span><span>Role</span><span>Status</span><span>Action</span></div>{staff.map(user => {
      const actions = staffAccountActions(currentRole, user.role, user.isActive, user.id === currentUserId);
      return <div className="admin-table-row" key={user.id}><span>{user.name}</span><span>{user.email}</span><span>{user.role}</span><span>{user.isActive ? "Active" : "Inactive"}</span><span className="staff-actions">
        {actions.isProtected ? <span>Protected</span> : <>
          {actions.canEdit && <button type="button" className="small-action" onClick={() => { setFeedback(null); setEditing(user.id); setForm({ name: user.name, email: user.email, password: "", role: user.role }); }}>Edit</button>}
          {actions.canToggleActive && <button type="button" className="small-action" onClick={() => { setFeedback(null); update.mutate({ id: user.id, isActive: !user.isActive }); }}>{user.isActive ? "Deactivate" : "Activate"}</button>}
          {actions.canDelete && <button type="button" className="icon-button delete-action" aria-label={`Delete ${user.role.toLowerCase()} account for ${user.name}`} title="Delete inactive account" onClick={() => onDelete(user)}><Trash2 size={16} /></button>}
        </>}
      </span></div>;
    })}</div>
  </>;
}
function CategoryPanel({ categories, canManage, onDelete }: { categories: Array<{ id: string; name: string; isActive: boolean }>; canManage: boolean; onDelete: (category: { id: string; name: string }) => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const create = useMutation({ mutationFn: () => apiRequest("/admin/categories", { method: "POST", body: JSON.stringify({ name }) }), onSuccess: async () => { setName(""); await queryClient.invalidateQueries({ queryKey: ["admin-categories"] }); await queryClient.invalidateQueries({ queryKey: ["categories"] }); } });
  return <><div className="operations-toolbar"><input value={name} onChange={event => setName(event.target.value)} placeholder="New category name" />{canManage && <button className="small-action" disabled={!name} onClick={() => create.mutate()}>Add category</button>}</div><div className="admin-table">{categories.map(category => <div className="admin-table-row category-row" key={category.id}><span>{category.name}</span><span>{category.isActive ? "Active" : "Inactive"}</span>{canManage && <button type="button" className="icon-button delete-action" aria-label={`Delete category ${category.name}`} title="Delete category" onClick={() => onDelete(category)}><Trash2 size={16} /></button>}</div>)}</div></>;
}

function SettingsPanel({ settings, onDelete }: { settings: Array<{ key: string; value: string }>; onDelete: (setting: { key: string }) => void }) {
  const queryClient = useQueryClient();
  const [key, setKey] = useState(""); const [value, setValue] = useState("");
  const save = useMutation({ mutationFn: () => apiRequest(`/admin/settings/${encodeURIComponent(key)}`, { method: "PUT", body: JSON.stringify({ value }) }), onSuccess: async () => { setKey(""); setValue(""); await queryClient.invalidateQueries({ queryKey: ["admin-settings"] }); } });
  return <><div className="operations-toolbar"><input value={key} onChange={event => setKey(event.target.value)} placeholder="Setting key" /><input value={value} onChange={event => setValue(event.target.value)} placeholder="Public content value" /><button className="small-action" disabled={!key} onClick={() => save.mutate()}>Save</button></div><div className="admin-table">{settings.map(setting => <div className="admin-table-row content-row" key={setting.key}><span>{setting.key}</span><span>{setting.value}</span><button type="button" className="icon-button delete-action" aria-label={`Delete content setting ${setting.key}`} title="Delete content setting" onClick={() => onDelete(setting)}><Trash2 size={16} /></button></div>)}</div></>;
}

function AdminDashboard() {
  const navigate = useNavigate();
  const me = useAuthUserQuery();
  const authState = resolveAuthQueryState(me);
  const dashboard = useQuery<{ totalProducts: number; publishedProducts: number; inventoryUnits: number; newContacts: number; newTradeIns: number; newPartnerships: number }>({ queryKey: ["admin-dashboard"], queryFn: () => apiRequest<{ totalProducts: number; publishedProducts: number; inventoryUnits: number; newContacts: number; newTradeIns: number; newPartnerships: number }>("/admin/dashboard").then(result => result.data), enabled: authState.status === "authenticated" });
  const products = useQuery<Product[]>({ queryKey: ["admin-products"], queryFn: () => apiRequest<Product[]>("/admin/products").then(result => result.data), enabled: authState.status === "authenticated" });
  const logout = useMutation({ mutationFn: () => apiRequest<null>("/auth/logout", { method: "POST" }), onSuccess: () => { clearAuthenticatedQueryCache(queryClient); navigate("/login", { replace: true }); } });
  const removeProduct = useMutation({ mutationFn: (id: string) => apiRequest<null>(`/admin/products/${id}`, { method: "DELETE" }), onSuccess: () => products.refetch() });
  const publishProduct = useMutation({ mutationFn: ({ id, isPublished }: { id: string; isPublished: boolean }) => apiRequest(`/admin/products/${id}/publish`, { method: "PATCH", body: JSON.stringify({ isPublished }) }), onSuccess: () => products.refetch() });
  useEffect(() => {
    if (authState.status === "unauthenticated") clearPrivateDataAfterUnauthorized(me.error, queryClient);
  }, [authState.status, me.error]);
  if (authState.status === "loading") return <div className="admin-loading">Checking secure session...</div>;
  if (authState.status === "unauthenticated") return <Navigate to="/login" replace state={{ message: "Your session has expired. Please sign in again." }} />;
  if (authState.status === "unavailable") return <AuthUnavailable onRetry={() => { void me.refetch(); }} />;
  if (authState.user.role === "CUSTOMER") return <Navigate to="/account" replace />;
  const currentUser = authState.user;
  const stats = dashboard.data;
  return <div className="admin-shell"><aside className="admin-sidebar"><Logo /><Link to="/profile" className="admin-user" aria-label="Open profile"><span>{currentUser.name.slice(0, 1)}</span><div><strong>{currentUser.name}</strong><small>{currentUser.role}</small></div></Link><nav><NavLink to="/admin" end><LayoutDashboard size={17} /> Overview</NavLink><a href="#products"><PackageCheck size={17} /> Products</a><a href="#operations"><CircleHelp size={17} /> Operations</a>{(currentUser.role === "ADMIN" || currentUser.role === "FOUNDER") && <a href="#operations"><Users size={17} /> Management</a>}</nav><button className="admin-logout" disabled={logout.isPending} onClick={() => logout.mutate()}><LogOut size={17} /> {logout.isPending ? "Signing out..." : "Sign out"}</button></aside><main className="admin-main"><div className="admin-topbar"><div><p className="eyebrow">Mobedoor operations</p><h1>Hello, {currentUser.name}.</h1></div><span className="secure-badge"><ShieldCheck size={15} /> Secure workspace</span></div>{authState.verificationFailed && <AuthVerificationNotice onRetry={() => { void me.refetch(); }} />}{dashboard.isLoading && <div className="admin-panel"><p className="admin-muted">Loading dashboard data...</p></div>}{dashboard.isError && <div className="admin-panel form-status form-error" role="alert">Dashboard data could not be loaded. Please refresh or sign in again.</div>}{!dashboard.isLoading && !dashboard.isError && <><div className="admin-stats">{[["Total products", stats?.totalProducts ?? 0], ["Published", stats?.publishedProducts ?? 0], ["Inventory units", stats?.inventoryUnits ?? 0], ["New contact enquiries", stats?.newContacts ?? 0], ["Trade-in requests", stats?.newTradeIns ?? 0], ["Partnership requests", stats?.newPartnerships ?? 0]].map(([label, value]) => <div className="admin-stat" key={label as string}><span>{label}</span><strong>{value}</strong></div>)}</div><section className="admin-panel"><div className="admin-panel-heading"><div><p className="eyebrow">Live overview</p><h2>Business signals</h2></div></div><div className="admin-chart">{[["Published products", stats?.publishedProducts ?? 0], ["Inventory units", stats?.inventoryUnits ?? 0], ["Contact enquiries", stats?.newContacts ?? 0], ["Trade-in requests", stats?.newTradeIns ?? 0], ["Partnership requests", stats?.newPartnerships ?? 0]].map(([label, value]) => <div className="chart-row" key={label as string}><span>{label}</span><div className="chart-track"><i style={{ width: `${Math.min(100, Number(value) === 0 ? 0 : Math.max(8, Number(value) / Math.max(1, Number(stats?.inventoryUnits ?? 1)) * 100))}%` }} /></div><strong>{value}</strong></div>)}</div></section><section id="products" className="admin-panel"><div className="admin-panel-heading"><div><p className="eyebrow">Catalogue</p><h2>Product inventory</h2></div>{(currentUser.role === "ADMIN" || currentUser.role === "FOUNDER") && <Button to="/admin/products/new"><Plus size={16} /> Add product</Button>}</div>{products.isLoading ? <p className="admin-muted">Loading products...</p> : products.isError ? <p className="form-status form-error" role="alert">Products could not be loaded.</p> : products.data?.length ? <div className="admin-table"><div className="admin-table-row admin-table-head"><span>Product</span><span>SKU</span><span>Stock</span><span>Status</span><span>Action</span></div>{products.data.map(product => <div className="admin-table-row" key={product.id}><span><strong>{product.name}</strong><small>{product.brand} · {product.condition.replace("_", " ")}</small></span><span>{product.sku ?? "—"}</span><span>{product.stockQuantity}</span><span className={product.isPublished ? "status-live" : "status-draft"}>{product.isPublished ? "Published" : "Draft"}</span><span>{(currentUser.role === "ADMIN" || currentUser.role === "FOUNDER") && <><Link className="small-action" to={`/admin/products/${product.id}/edit`}>Edit</Link><button type="button" className="small-action" onClick={() => publishProduct.mutate({ id: product.id, isPublished: !product.isPublished })}>{product.isPublished ? "Unpublish" : "Publish"}</button><button type="button" className="icon-button" title="Delete product" onClick={() => { if (window.confirm("Delete this product?")) removeProduct.mutate(product.id); }}><Trash2 size={16} /></button></>}</span></div>)}</div> : <div className="admin-empty">No products have been created yet.</div>}</section><div id="operations"><AdminOperations canManage={currentUser.role === "ADMIN" || currentUser.role === "FOUNDER"} currentRole={currentUser.role} /></div></>}</main></div>;
}

function AdminProductForm({ productId }: { productId?: string }) {
  const navigate = useNavigate();
  const me = useAuthUserQuery();
  const authState = resolveAuthQueryState(me);
  const existingList = useQuery<Product[]>({ queryKey: ["admin-products-edit"], queryFn: () => apiRequest<Product[]>("/admin/products").then(result => result.data), enabled: Boolean(productId) });
  const existing = productId ? existingList.data?.find(item => item.id === productId) : undefined;
  const [uploadedImage, setUploadedImage] = useState<string | undefined>();
  const [imageRemoved, setImageRemoved] = useState(false);
  const [imageError, setImageError] = useState("");
  const mutation = useMutation({ mutationFn: (payload: Record<string, unknown>) => apiRequest<Product>(productId ? `/admin/products/${productId}` : "/admin/products", { method: productId ? "PATCH" : "POST", body: JSON.stringify(payload) }), onSuccess: () => navigate("/admin") });
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const imageUrls = uploadedImage ? [uploadedImage] : imageRemoved ? [] : (existing?.imageUrls ?? []);
    if (!imageUrls.length) {
      setImageError("Upload a product image before saving.");
      return;
    }
    setImageError("");
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    const { priceInr, originalPriceInr, ...productValues } = values;
    const prices = adminPricesToPaise(String(priceInr), originalPriceInr ? String(originalPriceInr) : productId ? null : undefined);
    const payload = { ...productValues, ...prices, ...(!productId ? { stockQuantity: Number(values.stockQuantity) } : {}), warrantyMonths: values.warrantyMonths ? Number(values.warrantyMonths) : undefined, imageUrls, specifications: {} };
    mutation.mutate(payload);
  };
  useEffect(() => {
    if (authState.status === "unauthenticated") clearPrivateDataAfterUnauthorized(me.error, queryClient);
  }, [authState.status, me.error]);
  if (authState.status === "loading") return <div className="admin-loading">Checking secure session...</div>;
  if (authState.status === "unauthenticated") return <Navigate to="/admin/login" replace />;
  if (authState.status === "unavailable") return <AuthUnavailable onRetry={() => { void me.refetch(); }} />;
  if (authState.user.role !== "ADMIN" && authState.user.role !== "FOUNDER") return <Navigate to="/admin" replace />;
  return <div className="admin-shell"><aside className="admin-sidebar"><Logo /><NavLink to="/admin">← Back to dashboard</NavLink></aside><main className="admin-main"><div className="admin-topbar"><div><p className="eyebrow">Catalogue</p><h1>{productId ? "Edit product." : "Add a product."}</h1></div></div>{authState.verificationFailed && <AuthVerificationNotice onRetry={() => { void me.refetch(); }} />}{productId && existingList.isLoading ? <p className="admin-muted">Loading product...</p> : <form className="admin-product-form" onSubmit={submit}><div className="form-row"><label>Product name<input name="name" required defaultValue={existing?.name} /></label><label>SKU<input name="sku" required defaultValue={existing?.sku} /></label></div><div className="form-row"><label>Brand<input name="brand" required defaultValue={existing?.brand} /></label><label>Model<input name="model" required defaultValue={existing?.model} /></label></div><div className="form-row"><label>Slug<input name="slug" required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" defaultValue={existing?.slug} /></label><label>Category<input name="category" required placeholder="Phones" defaultValue={existing?.category} /></label></div><div className="form-row"><label>Price (INR)<input name="priceInr" required type="number" min="0" step="0.01" defaultValue={existing ? paiseToInr(existing.priceInPaise) : undefined} /></label><label>Original price (INR)<input name="originalPriceInr" type="number" min="0" step="0.01" defaultValue={existing?.originalPriceInPaise ? paiseToInr(existing.originalPriceInPaise) : undefined} /></label></div><div className="form-row">{productId ? <label>Current stock<input value={`${existing?.stockQuantity ?? "—"} units`} readOnly /><small>To change stock, use the Inventory section in <Link to="/admin#operations">Admin Operations</Link>.</small></label> : <label>Initial stock quantity<input name="stockQuantity" required type="number" min="0" defaultValue={0} /></label>}<label>Condition<select name="condition" defaultValue={existing?.condition ?? "EXCELLENT"}><option>LIKE_NEW</option><option>EXCELLENT</option><option>GOOD</option><option>FAIR</option></select></label></div><ImageUpload initialUrl={existing?.imageUrls[0]} onUploaded={url => { setUploadedImage(url); setImageRemoved(false); setImageError(""); }} onRemoved={() => { setUploadedImage(undefined); setImageRemoved(true); }} /><label>Description<textarea name="description" required minLength={10} rows={5} defaultValue={existing?.description} /></label><button className="button primary" disabled={mutation.isPending}>{mutation.isPending ? "Saving..." : productId ? "Save changes" : "Create product"}<ArrowRight size={16} /></button>{imageError && <p className="form-status form-error" role="alert">{imageError}</p>}{mutation.isError && <p className="form-status form-error" role="alert">{(mutation.error as Error).message}</p>}</form>}</main></div>;
}

function ImageUpload({ initialUrl, onUploaded, onRemoved }: { initialUrl?: string; onUploaded: (url: string) => void; onRemoved: () => void }) {
  const [source, setSource] = useState<string>();
  const [sourceFile, setSourceFile] = useState<File>();
  const [cropping, setCropping] = useState(false);
  const [crop, setCrop] = useState<Point>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [cropWidth, setCropWidth] = useState("4");
  const [cropHeight, setCropHeight] = useState("5");
  const [area, setArea] = useState<Area>();
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [uploadedUrl, setUploadedUrl] = useState(initialUrl);
  const requestedAspect = Number(cropWidth) / Number(cropHeight);
  const cropAspect = Number.isFinite(requestedAspect) && requestedAspect > 0 ? requestedAspect : 1;
  const upload = useMutation({ mutationFn: ({ blob, filename }: { blob: Blob; filename: string }) => { const form = new FormData(); form.append("image", blob, filename); return apiRequest<{ url: string }>("/admin/product-images", { method: "POST", body: form }); }, onSuccess: result => { const uploadedUrl = result.data.url; setUploadedUrl(uploadedUrl); onUploaded(uploadedUrl); setError(""); setSource(undefined); setSourceFile(undefined); setCropping(false); }, onError: reason => setError(reason instanceof Error ? reason.message : "The image could not be uploaded.") });
  useEffect(() => {
    if (!source) return;
    return () => URL.revokeObjectURL(source);
  }, [source]);
  const selectFile = useCallback((file?: File) => {
    setError("");
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) { setError("Choose a JPG, PNG, or WebP image."); return; }
    if (file.size > 8 * 1024 * 1024) { setError("Images must be 8MB or smaller."); return; }
    setSource(URL.createObjectURL(file)); setSourceFile(file); setCropping(false); setCrop({ x: 0, y: 0 }); setZoom(1); setRotation(0);
  }, []);
  const applyCrop = async () => {
    if (!source) return;
    try {
      const croppedBlob = await createCroppedImage(source, area, rotation);
      await upload.mutateAsync({ blob: croppedBlob, filename: "product-image.jpg" });
    } catch (reason) { setError(reason instanceof Error ? reason.message : "The image could not be prepared."); }
  };
  return <div className="image-upload-field">
    <span className="upload-label">Product image <small>JPG, PNG, or WebP · max 8MB · original image or optional free-size crop</small></span>
    {source ? <div className="cropper-panel">
      {cropping
        ? <div className="cropper-stage"><Cropper image={source} crop={crop} zoom={zoom} rotation={rotation} aspect={cropAspect} onCropChange={setCrop} onZoomChange={setZoom} onRotationChange={setRotation} onCropComplete={(_, pixels) => setArea(pixels)} /></div>
        : <div className="original-image-preview"><img src={source} alt="Preview of selected product image" /></div>}
      <div className="cropper-controls">
        {cropping && <>
          <label>Crop width<input type="number" min=".1" max="20" step=".1" value={cropWidth} onChange={event => setCropWidth(event.target.value)} /></label>
          <label>Crop height<input type="number" min=".1" max="20" step=".1" value={cropHeight} onChange={event => setCropHeight(event.target.value)} /></label>
          <label>Zoom<input type="range" min="1" max="3" step=".1" value={zoom} onChange={event => setZoom(Number(event.target.value))} /></label>
          <label>Rotate<input type="range" min="-180" max="180" value={rotation} onChange={event => setRotation(Number(event.target.value))} /></label>
          <button type="button" className="small-action" onClick={() => { setCrop({ x: 0, y: 0 }); setZoom(1); setRotation(0); }}>Reset</button>
        </>}
        {!cropping && <button type="button" className="small-action" onClick={() => { setCropping(true); setCrop({ x: 0, y: 0 }); setZoom(1); setRotation(0); }}>Crop image</button>}
        {cropping
          ? <button type="button" className="small-action" onClick={() => setCropping(false)} disabled={upload.isPending}>Back to preview</button>
          : <button type="button" className="small-action" onClick={() => { setSource(undefined); setSourceFile(undefined); }} disabled={upload.isPending}>Cancel</button>}
        {!cropping && <button type="button" className="small-action" disabled={upload.isPending || !sourceFile} onClick={() => sourceFile && void upload.mutateAsync({ blob: sourceFile, filename: sourceFile.name })}>{upload.isPending ? "Uploading..." : "Upload original"}</button>}
        {cropping && <button type="button" className="small-action" disabled={upload.isPending} onClick={() => void applyCrop()}>{upload.isPending ? "Uploading..." : "Apply crop & upload"}</button>}
      </div>
    </div> : <label className={`upload-dropzone ${dragging ? "is-dragging" : ""}`} onDragOver={event => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={event => { event.preventDefault(); setDragging(false); selectFile(event.dataTransfer.files[0]); }}><input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => selectFile(event.target.files?.[0])} /><strong>Drop an image here or browse your device</strong><span>Use a clear product photo. {uploadedUrl ? "Uploading a new image will replace the current one." : ""}</span></label>}
    {error && <p className="form-status form-error" role="alert">{error}</p>}
    {uploadedUrl && !source && <div className="upload-preview-wrap"><img className="upload-preview" src={uploadedUrl} alt="Uploaded product" /><button type="button" className="small-action" onClick={() => { setUploadedUrl(undefined); onRemoved(); }}>Remove image</button></div>}
  </div>;
}

function App() { return <Routes><Route path="/login" element={<Login />} /><Route path="/admin/login" element={<Login />} /><Route path="/register" element={<Register />} /><Route path="/setup" element={<InitialSetup />} /><Route path="/account" element={<Account />} /><Route path="/profile" element={<EmployeeProfile />} /><Route path="/admin/products/new" element={<AdminProductForm />} /><Route path="/admin/products/:productId/edit" element={<AdminProductEdit />} /><Route path={SELL_MOBILE_ADMIN_ROUTE} element={<AdminSellMobilePage />} /><Route path="/admin/*" element={<AdminDashboard />} /><Route path="/staff/*" element={<AdminDashboard />} /><Route path="*" element={<Layout><Routes><Route path="/" element={<Home />} /><Route path="/about" element={<About />} /><Route path="/services" element={<Services />} /><Route path="/products" element={<Products />} /><Route path="/devices" element={<Products />} /><Route path="/products/:slug" element={<ProductDetails />} /><Route path="/trade-in" element={<FormPage type="trade" />} /><Route path="/repair-booking" element={<RepairBookingPage />} /><Route path="/partnership" element={<FormPage type="partner" />} /><Route path="/contact" element={<Contact />} /><Route path="/how-it-works" element={<HowItWorks />} /><Route path={SELL_MOBILE_ROUTE} element={<SellMobilePage />} /><Route path="*" element={<Home />} /></Routes></Layout>} /></Routes>; }

function AdminProductEdit() { const { productId } = useParams(); return <AdminProductForm productId={productId} />; }

createRoot(document.getElementById("root")!).render(<StrictMode><QueryClientProvider client={queryClient}><BrowserRouter><SeoManager /><App /></BrowserRouter></QueryClientProvider></StrictMode>);
