"use client";

/* eslint-disable @next/next/no-img-element -- private image drafts are bounded inline images */
import { createContext, useContext, useState, type ReactNode } from "react";

const BookingSiteDraft = createContext<{
  cover: string | null;
  setCover: (cover: string | null) => void;
  logo: string | null;
  setLogo: (logo: string | null) => void;
  address: string | null;
  setAddress: (address: string | null) => void;
  setupComplete: boolean;
  completeSetup: () => void;
} | null>(null);

export function BookingSiteDraftProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [cover, setCover] = useState<string | null>(null);
  const [logo, setLogo] = useState<string | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [setupComplete, setSetupComplete] = useState(false);
  return (
    <BookingSiteDraft.Provider
      value={{
        cover,
        setCover,
        logo,
        setLogo,
        address,
        setAddress,
        setupComplete,
        completeSetup: () => setSetupComplete(true),
      }}
    >
      {children}
    </BookingSiteDraft.Provider>
  );
}

export function useBookingSiteDraft() {
  return useContext(BookingSiteDraft);
}

export function bookingSiteDraftImageFile(url: string) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(url);
  if (!match) throw new Error("Invalid image draft");
  const bytes = Uint8Array.from(atob(match[2]), (byte) => byte.charCodeAt(0));
  return new File([bytes], "booking-site-photo", { type: match[1] });
}

export function BookingSiteCoverImage({
  url,
  alt = "Cover photo",
}: {
  url: string;
  alt?: string;
}) {
  return <img className="booking-site-cover-image" src={url} alt={alt} />;
}
