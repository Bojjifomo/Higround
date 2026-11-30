"use client";
import { useActionState } from "react";
import { Button } from "@/components/ui";
import { uploadActivityFile, type FormState } from "../../actions";

export function FileUploadForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(uploadActivityFile, null);
  return (
    <form action={action} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="file"
          name="file"
          accept=".fit,.gpx"
          required
          aria-label="Pilih file .FIT atau .GPX"
          className="block max-w-full rounded border-2 border-black bg-white px-2 py-1 text-xs file:mr-2 file:rounded file:border-0 file:bg-hg-cream file:px-2 file:py-1 file:text-xs file:font-bold"
        />
        <Button variant="ghost" disabled={pending}>
          {pending ? "Mengunggah..." : "Upload .FIT / .GPX"}
        </Button>
      </div>
      {state && (
        <p role="status" className={`text-xs font-bold ${state.ok ? "text-green-700" : "text-hg-red"}`}>
          {state.message}
        </p>
      )}
    </form>
  );
}
