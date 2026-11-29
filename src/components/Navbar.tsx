import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Link, useLocation } from "react-router-dom";
import { Menu, X, Phone, UserCircle, LogIn, Shield, ChevronDown } from "lucide-react";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import Logo from "@/components/Logo";
import { usePublicWebsiteContent } from "@/hooks/usePublicWebsiteContent";

const builtInNavigation: Record<string, { translationKey: string; href: string }> = {
  home: { translationKey: "nav.home", href: "#home" },
  services: { translationKey: "nav.services", href: "#services" },
  about: { translationKey: "nav.about", href: "#about" },
  "home-visit": { translationKey: "nav.homeVisit", href: "#home-visit" },
  testimonials: { translationKey: "nav.testimonials", href: "#testimonials" },
  contact: { translationKey: "nav.contact", href: "#contact" },
};

const Navbar = () => {
  const { lang, setLang, t } = useLanguage();
  const location = useLocation();
  const { data } = usePublicWebsiteContent();
  const isHome = location.pathname === "/";
  const hrefFor = (href: string) => (href.startsWith("#") && !isHome ? `/${href}` : href);
  const [isOpen, setIsOpen] = useState(false);
  const [patientIn, setPatientIn] = useState(false);
  const [adminIn, setAdminIn] = useState(false);
  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem("portal_session_v1") ?? "null");
      setPatientIn(!!s && s.expiresAt > Date.now());
    } catch { setPatientIn(false); }
    supabase.auth.getSession().then(({ data }) => setAdminIn(!!data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, sess) => setAdminIn(!!sess));
    return () => sub.subscription.unsubscribe();
  }, [location.pathname]);
  const signedIn = patientIn || adminIn;

  const sectionItems = data.homepage.section_order.flatMap((key) => {
    if (key === "appointment" || data.homepage.hidden_sections.includes(key)) return [];
    const builtIn = builtInNavigation[key];
    if (builtIn) return [{ id: `section-${key}`, label: t(builtIn.translationKey), href: builtIn.href }];
    const section = data.sections.find((item) => item.section_key === key);
    if (!section?.show_in_menu) return [];
    return [{
      id: `section-${key}`,
      label: lang === "ta" && section.title_ta ? section.title_ta : section.title_en,
      href: `#${section.section_key}`,
    }];
  });
  const pageItems = data.pages.filter((page) => page.show_in_menu).map((page) => ({
    id: `page-${page.id}`,
    label: lang === "ta" && page.title_ta ? page.title_ta : page.title_en,
    href: `/pages/${page.slug}`,
  }));
  const navItems = [...sectionItems, ...pageItems];
  const desktopItems = navItems.slice(0, 6);
  const moreItems = navItems.slice(6);

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 bg-background/95 backdrop-blur-md border-b border-border shadow-sm">
      <div className="container mx-auto px-4 flex items-center justify-between h-16 md:h-20">
        <Link to="/" className="flex items-center gap-2">
          <Logo tone="teal" size="sm" />
        </Link>

        <div className="hidden lg:flex items-center gap-5">
          {desktopItems.map((item) => (
            <a key={item.id} href={hrefFor(item.href)} className="text-sm font-medium text-foreground/80 hover:text-primary transition-colors">
              {item.label}
            </a>
          ))}
          {moreItems.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger className="inline-flex items-center gap-1 text-sm font-medium text-foreground/80 hover:text-primary">
                More <ChevronDown className="h-3.5 w-3.5" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="bg-background z-50">
                {moreItems.map((item) => <DropdownMenuItem key={item.id} asChild><a href={hrefFor(item.href)}>{item.label}</a></DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => setLang(lang === "en" ? "ta" : "en")}
            className="text-xs font-semibold px-3 py-1.5 rounded-full border border-primary text-primary hover:bg-primary hover:text-primary-foreground transition-colors"
          >
            {lang === "en" ? "தமிழ்" : "English"}
          </button>

          <DropdownMenu>
            <DropdownMenuTrigger className="hidden md:inline-flex items-center gap-2 border border-primary text-primary px-4 py-2 rounded-lg text-sm font-semibold hover:bg-primary hover:text-primary-foreground transition-colors">
              <LogIn className="w-4 h-4" />
              {signedIn ? "My Account" : "Login"}
              <ChevronDown className="w-3 h-3" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56 bg-background z-50">
              <DropdownMenuLabel>{signedIn ? "Go to" : "Sign in as"}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link to="/patient-portal" className="cursor-pointer">
                  <UserCircle className="w-4 h-4 mr-2" />
                  {patientIn ? "My Patient Portal" : "Patient Portal"}
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link to="/admin" className="cursor-pointer">
                  <Shield className="w-4 h-4 mr-2" />
                  {adminIn ? "Admin Dashboard" : "Admin / Staff"}
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <a
            href={hrefFor("#appointment")}
            className="hidden md:inline-flex items-center gap-2 bg-gradient-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-semibold hover:opacity-90 transition-opacity"
          >
            <Phone className="w-4 h-4" />
            {t("nav.bookAppointment")}
          </a>

          <button onClick={() => setIsOpen(!isOpen)} className="lg:hidden p-2 text-foreground" aria-label={isOpen ? "Close menu" : "Open menu"}>
            {isOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="max-h-[calc(100vh-4rem)] overflow-y-auto lg:hidden bg-background border-b border-border px-4 pb-4">
          {navItems.map((item) => (
            <a
              key={item.id}
              href={hrefFor(item.href)}
              onClick={() => setIsOpen(false)}
              className="block py-2 text-sm font-medium text-foreground/80 hover:text-primary transition-colors"
            >
              {item.label}
            </a>
          ))}
          <Link
            to="/patient-portal"
            onClick={() => setIsOpen(false)}
            className="mt-2 flex items-center justify-center gap-2 border border-primary text-primary px-4 py-2 rounded-lg text-sm font-semibold"
          >
            <UserCircle className="w-4 h-4" />
            {patientIn ? "My Patient Portal" : "Patient Login"}
          </Link>
          <Link
            to="/admin"
            onClick={() => setIsOpen(false)}
            className="mt-2 flex items-center justify-center gap-2 border border-primary text-primary px-4 py-2 rounded-lg text-sm font-semibold"
          >
            <Shield className="w-4 h-4" />
            {adminIn ? "Admin Dashboard" : "Admin Login"}
          </Link>
          <a
            href={hrefFor("#appointment")}
            onClick={() => setIsOpen(false)}
            className="mt-2 flex items-center justify-center gap-2 bg-gradient-primary text-primary-foreground px-4 py-2 rounded-lg text-sm font-semibold"
          >
            <Phone className="w-4 h-4" />
            {t("nav.bookAppointment")}
          </a>
        </div>
      )}
    </nav>
  );
};

export default Navbar;
