// Cloudinary unsigned upload helper. Upload presets live in Cloudinary settings.
const CLOUD_NAME = 'yymkhhbd';
const UPLOAD_PRESET = 'benco-reports';

export async function uploadToCloudinary(file) {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', UPLOAD_PRESET);
  const res = await fetch(`https://api.cloudinary.com/v1_1/${CLOUD_NAME}/image/upload`, { method: 'POST', body: formData });
  if (!res.ok) throw new Error('Upload failed: ' + res.status);
  const data = await res.json();
  return { url: data.secure_url, format: data.format, pages: data.pages || 1 };
}

// For a multi-page PDF already uploaded to Cloudinary, return the URL that renders
// the given page (1-indexed) as a JPEG so <img> tags and html2canvas can handle it.
export function cloudinaryPdfPageUrl(secureUrl, pageNum) {
  // secureUrl looks like https://res.cloudinary.com/<cloud>/image/upload/v<ver>/<public_id>.pdf
  // We inject page + format transformations after '/upload/'.
  return secureUrl.replace('/upload/', `/upload/pg_${pageNum}/f_jpg/`);
}
