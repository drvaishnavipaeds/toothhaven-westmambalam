import { Link, useParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { LanguageProvider, useLanguage } from "@/contexts/LanguageContext";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import HavenAIChatbot from "@/components/HavenAIChatbot";
import WebsiteMedia from "@/components/WebsiteMedia";
import { usePublicWebsiteContent } from "@/hooks/usePublicWebsiteContent";

const WebsitePageContent = () => {
  const { slug } = useParams();
  const { lang } = useLanguage();
  const { data, isPlaceholderData, isFetching } = usePublicWebsiteContent();
  const page = data.pages.find((item) => item.slug === slug);

  if (isPlaceholderData && isFetching) {
    return <main className="container mx-auto px-4 py-32 text-center text-muted-foreground">Loading…</main>;
  }

  if (!page) {
    return (
      <main className="container mx-auto px-4 py-32 text-center">
        <h1 className="mb-3 text-2xl font-bold text-foreground">Page not found</h1>
        <Link to="/" className="text-primary underline">Back to Tooth Haven</Link>
      </main>
    );
  }

  const title = lang === "ta" && page.title_ta ? page.title_ta : page.title_en;
  const content = lang === "ta" && page.content_ta ? page.content_ta : page.content_en;

  return (
    <main className="pb-20 pt-28">
      <article className="container mx-auto max-w-5xl px-4">
        <Link to="/" className="mb-8 inline-flex items-center gap-2 text-sm text-primary hover:underline">
          <ArrowLeft className="h-4 w-4" />{lang === "en" ? "Back to home" : "முகப்புக்குத் திரும்பு"}
        </Link>
        <h1 className="mb-8 text-3xl font-bold text-foreground md:text-5xl">{title}</h1>
        {page.image_url && <img src={page.image_url} alt={title} className="mb-8 max-h-[34rem] w-full rounded-2xl object-cover shadow-elevated" />}
        {page.video_url && (
          <div className="mb-8">
            <WebsiteMedia id={page.id} url={page.video_url} titleEn={page.title_en} titleTa={page.title_ta} lang={lang} />
          </div>
        )}
        {content && <div className="whitespace-pre-wrap text-base leading-8 text-muted-foreground">{content}</div>}
      </article>
    </main>
  );
};

const WebsitePage = () => (
  <LanguageProvider>
    <Navbar />
    <WebsitePageContent />
    <Footer />
    <HavenAIChatbot />
  </LanguageProvider>
);

export default WebsitePage;
