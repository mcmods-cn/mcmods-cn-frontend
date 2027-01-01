"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { API_BASE_URL, backendFetch, isBearerAccessToken } from "../_lib/api";
import { useNearViewport } from "./use-near-viewport";

export function BlueprintCover({ path, token }: { path: string | File; token?: string }) {
  const { ref, near } = useNearViewport<HTMLDivElement>();
  const [source, setSource] = useState("");
  useEffect(() => {
    if (!near) return;
    if (typeof path === "string" && (!path.startsWith("/") || path.startsWith("//") || path.includes("\\"))) return;
    const controller = new AbortController();
    let objectURL = "";
    const headers = new Headers();
    if (isBearerAccessToken(token)) headers.set("Authorization", `Bearer ${token}`);
    const image = typeof path === "string"
      ? backendFetch(`${API_BASE_URL}${path}`, { credentials: "include", headers, signal: controller.signal })
        .then(response => response.ok && response.status !== 204 ? response.blob() : null)
      : Promise.resolve(path);
    image.then((blob) => {
        if (!blob || controller.signal.aborted) return;
        objectURL = URL.createObjectURL(blob);
        setSource(objectURL);
      })
      .catch(() => undefined);
    return () => {
      controller.abort();
      if (objectURL) URL.revokeObjectURL(objectURL);
    };
  }, [near, path, token]);
  return <div ref={ref} className="relative aspect-[121/75] bg-[var(--panel-subtle)]">{source ? <Image unoptimized fill alt="" className="object-cover" sizes="(min-width: 1280px) 33vw, (min-width: 768px) 50vw, 100vw" src={source} /> : null}</div>;
}
