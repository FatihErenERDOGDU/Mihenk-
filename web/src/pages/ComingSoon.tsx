import { Empty, PageHeader } from "../components/ui";

/** Menüde yeri ayrılmış, henüz geliştirilmemiş bölümler için. */
export default function ComingSoon({ title, text }: { title: string; text: string }) {
  return (
    <>
      <PageHeader title={title} />
      <div className="card"><Empty><b>Bu bölüm henüz hazır değil.</b><br />{text}</Empty></div>
    </>
  );
}
