import { v2 as cloudinary, UploadApiResponse } from "cloudinary";
import fs from "node:fs";

const cloudName = process.env.CLOUDINARY_CLOUD_NAME || "";
const apiKey = process.env.CLOUDINARY_API_KEY || "";
const apiSecret = process.env.CLOUDINARY_API_SECRET || "";

cloudinary.config({
  cloud_name: cloudName,
  api_key: apiKey,
  api_secret: apiSecret,
  secure: true,
});

export async function uploadMediaToCloudinary(
  localFilePath: string,
  options: {
    folder?: string;
    resourceType?: "image" | "video" | "auto" | "raw";
    publicId?: string;
  } = {},
): Promise<{
  success: boolean;
  url?: string;
  secureUrl?: string;
  publicId?: string;
  format?: string;
  bytes?: number;
  error?: string;
}> {
  if (!fs.existsSync(localFilePath)) {
    return { success: false, error: `File not found: ${localFilePath}` };
  }
  if (!cloudName || !apiKey || !apiSecret) {
    return { success: false, error: "Cloudinary is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET on the server." };
  }

  try {
    const res: UploadApiResponse = await cloudinary.uploader.upload(localFilePath, {
      folder: options.folder || "myytstudio",
      resource_type: options.resourceType || "auto",
      public_id: options.publicId,
      overwrite: true,
    });

    return {
      success: true,
      url: res.url,
      secureUrl: res.secure_url,
      publicId: res.public_id,
      format: res.format,
      bytes: res.bytes,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[Cloudinary Upload Error]:", msg);
    return { success: false, error: msg };
  }
}

/** Upload a media file to Cloudinary using a stream so large videos do not have to be buffered in RAM. */
export async function uploadLargeMediaToCloudinary(
  localFilePath: string,
  options: { folder?: string; resourceType?: "image" | "video" | "auto" | "raw"; publicId?: string } = {},
): Promise<{ success: boolean; secureUrl?: string; publicId?: string; bytes?: number; error?: string }> {
  if (!fs.existsSync(localFilePath)) return { success: false, error: "Media file not found." };
  if (!cloudName || !apiKey || !apiSecret) return { success: false, error: "Cloudinary credentials are not configured." };
  try {
    const result = await cloudinary.uploader.upload_large(localFilePath, {
        folder: options.folder || "myytstudio",
        resource_type: options.resourceType || "video",
        public_id: options.publicId,
        overwrite: true,
        chunk_size: 20_000_000,
      }) as UploadApiResponse;
    return { success: true, secureUrl: result.secure_url, publicId: result.public_id, bytes: result.bytes };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function getCloudinaryStatus(): Promise<{
  connected: boolean;
  cloudName: string;
  error: string | null;
}> {
  if (!cloudName || !apiKey || !apiSecret) return { connected: false, cloudName, error: "Cloudinary credentials are not configured." };
  try {
    const res = await cloudinary.api.ping();
    return {
      connected: res.status === "ok",
      cloudName,
      error: null,
    };
  } catch (err: unknown) {
    return {
      connected: false,
      cloudName,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

