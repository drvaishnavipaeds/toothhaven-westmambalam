import { LanguageProvider } from "@/contexts/LanguageContext";
import Navbar from "@/components/Navbar";
import HeroSection from "@/components/HeroSection";
import ServicesSection from "@/components/ServicesSection";
import AboutSection from "@/components/AboutSection";
import HomeVisitSection from "@/components/HomeVisitSection";
import TestimonialsSection from "@/components/TestimonialsSection";
import AppointmentSection from "@/components/AppointmentSection";
import ContactSection from "@/components/ContactSection";
import Footer from "@/components/Footer";
import HavenAIChatbot from "@/components/HavenAIChatbot";
import WebsiteSection from "@/components/WebsiteSection";
import { usePublicWebsiteContent } from "@/hooks/usePublicWebsiteContent";

const IndexContent = () => {
  const { data } = usePublicWebsiteContent();
  const customSections = new Map(data.sections.map((section) => [section.section_key, section]));
  const builtInSections: Record<string, React.ReactNode> = {
    home: <HeroSection homepage={data.homepage} />,
    services: <ServicesSection items={data.services} />,
    about: <AboutSection homepage={data.homepage} />,
    "home-visit": <HomeVisitSection />,
    testimonials: <TestimonialsSection />,
    appointment: <AppointmentSection />,
    contact: <ContactSection />,
  };

  return (
    <>
      <Navbar />
      <main>
        {data.homepage.section_order.map((key, index) => {
          if (data.homepage.hidden_sections.includes(key)) return null;
          const customSection = customSections.get(key);
          if (customSection) return <WebsiteSection key={key} section={customSection} index={index} />;
          return <div key={key}>{builtInSections[key] || null}</div>;
        })}
      </main>
      <Footer />
      <HavenAIChatbot />
    </>
  );
};

const Index = () => (
  <LanguageProvider>
    <IndexContent />
  </LanguageProvider>
);

export default Index;
