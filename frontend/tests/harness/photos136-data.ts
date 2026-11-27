import type { Appointment, Attachment } from "../../src/types";

export const photoRows: Attachment[] = [
  "reference",
  "before",
  "during",
  "after",
  "document",
].map((category, index) => ({
  id: 13601 + index,
  name: index === 4 ? "Documento anterior" : `Foto ${index + 1}`,
  description:
    index === 4 ? "" : `Descrição ${index + 1}\nSegunda linha da descrição`,
  version: 7,
  can_edit: [1, 3].includes(index),
  can_remove: [0, 3].includes(index),
  category,
  content_type: index === 4 ? "application/pdf" : "image/jpeg",
  size: 2400,
  uploaded_at: "2026-11-05T12:30:00Z",
  uploaded_by: "Técnico de teste",
  url: `/api/attachments/${13601 + index}/file/`,
}));
// Only the fields read by ExecutionPhotos are needed in this component fixture.
export const photoAppointment = {
  id: 136,
  identifier: "00136",
  status: "working",
} as Appointment;
