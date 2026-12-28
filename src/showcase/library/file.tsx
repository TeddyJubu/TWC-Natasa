import * as React from "react";
import portrait from "@/showcase/assets/member-elena.jpg";
import { FileButton, FileDrop, FileRow, PhotoPicker } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";

/** Choose or drop a photo: it uploads for two seconds. Anything else is refused. Nothing leaves the page. */
function DropDemo() {
  const [file, setFile] = React.useState<File>();
  const [done, setDone] = React.useState(0);
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    if (!file || done >= 1) return undefined;
    const t = setTimeout(() => setDone((d) => Math.min(1, d + 0.2)), 350);
    return () => clearTimeout(t);
  }, [file, done]);
  return (
    <div className="w-96 max-w-full">
      <FileDrop accept="image/jpeg,image/png,image/webp" hint="JPG, PNG or WebP, up to 5 MB" error={error} onFiles={([next]) => {
        if (!next || !["image/jpeg", "image/png", "image/webp"].includes(next.type)) return setError("That isn’t a photo. Use a JPG, PNG or WebP.");
        if (next.size > 5_000_000) return setError("That photo is over 5 MB.");
        setError(""); setFile(next); setDone(0);
      }} />
      {file && <FileRow name={file.name} bytes={file.size} state={done < 1 ? "uploading" : "done"} progress={done} onRemove={() => setFile(undefined)} />}
    </div>
  );
}
const none = () => undefined;
/** As it looks with a file held over it, which only a real drag can do. */
const HeldOver = () => <div className="w-full" ref={(el) => el?.querySelector(".ui-drop")?.setAttribute("data-over", "")}><FileDrop hint="JPG, PNG or WebP, up to 5 MB" onFiles={none} /></div>;

const entry: Entry = {
  id: "file", name: "Files and photos", group: "Forms", source: "src/ui/file.tsx",
  use: "FileButton in a row of actions, FileDrop where a photo is what the form is about, PhotoPicker for her portrait. The page checks and sends the file.",
  render: () => (
    <>
      <Stage title="FileButton" on="app">
        <State name="rest"><FileButton label="Choose photos" multiple onFiles={none} /></State>
        <State name="primary"><FileButton label="Choose photos" variant="primary" onFiles={none} /></State>
        <State name="busy"><FileButton label="Choose photos" busy busyLabel="Uploading…" onFiles={none} /></State>
        <State name="disabled"><FileButton label="Choose photos" disabled onFiles={none} /></State>
        <State name="link"><FileButton link label="Replace" of="Ana Reyes" onFiles={none} /></State>
        <State name="round"><FileButton round label="Attach picture" onFiles={none} /></State>
        <State name="round, busy"><FileButton round label="Attach picture" busy busyLabel="Uploading…" onFiles={none} /></State>
        <State name="round, disabled"><FileButton round label="Attach picture" disabled onFiles={none} /></State>
        <State name='link="quiet"'><FileButton link="quiet" label="Photo" multiple onFiles={none} /></State>
        <State name='link="quiet" busy'><FileButton link="quiet" label="Photo" busy busyLabel="Preparing…" onFiles={none} /></State>
        <State name='link="quiet" disabled'><FileButton link="quiet" label="Photo" disabled onFiles={none} /></State>
      </Stage>
      <Stage title="FileDrop" on="app">
        <State name="rest" className="w-80 max-w-full"><FileDrop hint="JPG, PNG or WebP, up to 5 MB" onFiles={none} /></State>
        <State name="a file over it" className="w-80 max-w-full"><HeldOver /></State>
        <State name="busy" className="w-80 max-w-full"><FileDrop hint="JPG, PNG or WebP, up to 5 MB" busy onFiles={none} /></State>
        <State name="refused" className="w-80 max-w-full"><FileDrop error="That isn’t a photo. Use a JPG, PNG or WebP." onFiles={none} /></State>
        <State name="disabled" className="w-80 max-w-full"><FileDrop hint="JPG, PNG or WebP, up to 5 MB" disabled onFiles={none} /></State>
        <State name="try it" className="max-w-full"><DropDemo /></State>
      </Stage>
      <Stage title="FileRow">
        <div className="w-96 max-w-full">
          <FileRow name="greenpoint-supper-long-table.jpg" bytes={2_400_000} src={portrait} onRemove={none} />
          <FileRow name="studio.png" state="uploading" progress={0.6} onRemove={none} />
          <FileRow name="market.webp" state="done" src={portrait} onRemove={none} />
          <FileRow name="notes.pdf" state="refused" error="That isn’t a photo." onRemove={none} />
          <FileRow name="with a question.jpg" bytes={840_000} src={portrait} onRemove={none}>What is this picture for?</FileRow>
        </div>
      </Stage>
      <Stage title="PhotoPicker" on="app">
        <State name="no photo"><PhotoPicker fallback="AR" label="Upload a portrait" onFiles={none} /></State>
        <State name="photo"><PhotoPicker src={portrait} fallback="AR" label="Replace a portrait" onFiles={none} /></State>
        <State name="busy"><PhotoPicker src={portrait} fallback="AR" label="Replace a portrait" busy onFiles={none} /></State>
      </Stage>
    </>
  ),
};
export default entry;
