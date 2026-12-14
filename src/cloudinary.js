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
  return data.secure_url;
}
