"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";

// Django backend base URL.
const BACKEND = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

// All admin-panel endpoints live under /admin-panel/api/ on Django
const API = `${BACKEND}/admin-panel/api`;
const MAIN_API = `${BACKEND}/admin-panel/api`;

// Google Client ID - replace with your actual Client ID
const GOOGLE_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || "YOUR_GOOGLE_CLIENT_ID";

// ─── Types ───────────────────────────────────────────────────────────────────

interface StatsEntry {
  doc_type: string;
  cnt: number;
}
interface Stats {
  total: number;
  by_doc_type: StatsEntry[];
}

interface DocResult {
  doc_id: number;
  chunk_id: string;
  content: string;
  doc_type: string;
  department: string;
  topic: string;
  score?: number;
  meta?: Record<string, unknown> | string;
}

interface Captain {
  captain_id: number;
  department: string;
  shift: string;
  semester: number;
  captain_rank: 1 | 2;
  captain_name: string;
  student_id?: string;
  phone?: string;
  email?: string;
  session_year?: string;
  is_active: boolean;
}

interface PriorityDoc {
  priority_id: number;
  doc_id: number;
  priority_order: number;
  reason?: string;
  created_at: string;
  is_active: boolean;
  chunk_id: string;
  content: string;
  doc_type: string;
  topic?: string;
  department?: string;
}

interface UnansweredQuery {
  query_id: number;
  user_query: string;
  rewritten_query?: string;
  query_source?: string;
  status: "pending" | "success";
  answered_doc_id?: number;
  answered_chunk_id?: string;
  created_at: string;
  updated_at: string;
}

type Tab = "update" | "add" | "captain" | "priority" | "unanswered";
type ToastKind = "ok" | "err" | "info";

interface Toast {
  id: number;
  msg: string;
  kind: ToastKind;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function esc(s: unknown): string {
  return String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[
        c
      ] ?? c)
  );
}

async function apiFetch(
  url: string,
  opts?: RequestInit
): Promise<{ ok: boolean; d: Record<string, unknown> }> {
  const r = await fetch(url, {
    ...opts,
    credentials: 'include', // IMPORTANT: Include cookies in all API calls
  });
  const d = await r.json();
  return { ok: r.ok, d };
}

// ─── Toast component ─────────────────────────────────────────────────────────

function Toaster({ toasts }: { toasts: Toast[] }) {
  const [isMobileToast, setIsMobileToast] = useState(false);

  useEffect(() => {
    const checkMobile = () => {
      setIsMobileToast(window.innerWidth <= 768);
    };
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  const colors: Record<ToastKind, React.CSSProperties> = {
    ok: {
      background: "#064e3b",
      color: "#bbf7d0",
      border: "1px solid #10b981",
    },
    err: {
      background: "#450a0a",
      color: "#fecaca",
      border: "1px solid #ef4444",
    },
    info: {
      background: "#0c4a6e",
      color: "#bae6fd",
      border: "1px solid #0ea5e9",
    },
  };
  return (
    <div
      style={{
        position: "fixed",
        bottom: isMobileToast ? 10 : 18,
        right: isMobileToast ? 10 : 18,
        left: isMobileToast ? 10 : "auto",
        zIndex: 9999,
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          style={{
            padding: isMobileToast ? "12px 14px" : "10px 14px",
            borderRadius: 8,
            fontSize: isMobileToast ? 14 : 13,
            maxWidth: isMobileToast ? "100%" : 360,
            boxShadow: "0 6px 20px rgba(0,0,0,.4)",
            ...colors[t.kind],
          }}
        >
          {t.msg}
        </div>
      ))}
    </div>
  );
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function AdminPage() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [userEmail, setUserEmail] = useState("");
  const [authError, setAuthError] = useState("");
  const [isAuthBusy, setIsAuthBusy] = useState(true);
  const [googleLoaded, setGoogleLoaded] = useState(false);
  const googleButtonRef = useRef<HTMLDivElement>(null);

  const [tab, setTab] = useState<Tab>("update");
  const toastIdRef = useRef(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  
  // Mobile responsive state
  const [isMobile, setIsMobile] = useState(false);

  // Stats
  const [stats, setStats] = useState<Stats | null>(null);

  // Search
  const [query, setQuery] = useState("");
  const [topK, setTopK] = useState(5);
  const [searchBusy, setSearchBusy] = useState(false);
  const [results, setResults] = useState<DocResult[]>([]);
  const [activeResult, setActiveResult] = useState<number | null>(null);

  // Update tab
  const [lookupKey, setLookupKey] = useState("");
  const [content, setContent] = useState("");
  const [docType, setDocType] = useState("");
  const [department, setDepartment] = useState("");
  const [topic, setTopic] = useState("");
  const [regen, setRegen] = useState(true);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [updateResult, setUpdateResult] = useState<{
    before: DocResult | null;
    after: DocResult | null;
  } | null>(null);

  // Add tab
  const [newChunkId, setNewChunkId] = useState("");
  const [newContent, setNewContent] = useState("");
  const [newDocType, setNewDocType] = useState("documents");
  const [newDepartment, setNewDepartment] = useState("");
  const [newTopic, setNewTopic] = useState("");
  const [newMeta, setNewMeta] = useState("");
  const [newNumQuestions, setNewNumQuestions] = useState(10);
  const [newImage, setNewImage] = useState<File | null>(null);
  const [newImagePreview, setNewImagePreview] = useState<string>("");
  const [addBusy, setAddBusy] = useState(false);
  const [addResult, setAddResult] = useState<string>("");

  // Captain tab
  const [capDept, setCapDept] = useState("");
  const [capShift, setCapShift] = useState("Day");
  const [capSemester, setCapSemester] = useState("1");
  const [capRank, setCapRank] = useState<1 | 2>(1);
  const [capName, setCapName] = useState("");
  const [capStudentId, setCapStudentId] = useState("");
  const [capPhone, setCapPhone] = useState("");
  const [capEmail, setCapEmail] = useState("");
  const [capSession, setCapSession] = useState("");
  const [capEditId, setCapEditId] = useState<number | null>(null);
  const [capSaveBusy, setCapSaveBusy] = useState(false);

  const [filterDept, setFilterDept] = useState("");
  const [filterShift, setFilterShift] = useState("");
  const [filterSemester, setFilterSemester] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [captainsBusy, setCaptainsBusy] = useState(false);
  const [captains, setCaptains] = useState<Captain[]>([]);
  const [captainsLoaded, setCaptainsLoaded] = useState(false);

  // Priority tab
  const [priorityDocs, setPriorityDocs] = useState<PriorityDoc[]>([]);
  const [priorityBusy, setPriorityBusy] = useState(false);
  const [priorityLoaded, setPriorityLoaded] = useState(false);
  const [prioritySearchQuery, setPrioritySearchQuery] = useState("");
  const [prioritySearchResults, setPrioritySearchResults] = useState<DocResult[]>([]);
  const [prioritySearchBusy, setPrioritySearchBusy] = useState(false);
  const [selectedDocForPriority, setSelectedDocForPriority] = useState<DocResult | null>(null);
  const [priorityOrder, setPriorityOrder] = useState(0);
  const [priorityReason, setPriorityReason] = useState("");

  // Unanswered queries tab
  const [uqList, setUqList] = useState<UnansweredQuery[]>([]);
  const [uqStatusFilter, setUqStatusFilter] = useState<"" | "pending" | "success">("pending");
  const [uqBusy, setUqBusy] = useState(false);
  const [uqLoaded, setUqLoaded] = useState(false);
  const [uqSelectedId, setUqSelectedId] = useState<number | null>(null);
  const [uqSelectedQuery, setUqSelectedQuery] = useState("");
  // answer form — mirrors Add New tab fields exactly (chunk_id auto-generated)
  const [uqContent, setUqContent] = useState("");
  const [uqDocType, setUqDocType] = useState("documents");
  const [uqDepartment, setUqDepartment] = useState("");
  const [uqTopic, setUqTopic] = useState("");
  const [uqMeta, setUqMeta] = useState("");
  const [uqNumQuestions, setUqNumQuestions] = useState(10);
  const [uqImage, setUqImage] = useState<File | null>(null);
  const [uqImagePreview, setUqImagePreview] = useState<string>("");
  const [uqSubmitBusy, setUqSubmitBusy] = useState(false);
  const [uqAnswerResult, setUqAnswerResult] = useState<string>("");

  // ── toast helper ─────────────────────────────────────────────────────────

  const toast = useCallback((msg: string, kind: ToastKind = "info") => {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev, { id, msg, kind }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 4000);
  }, []);

  // ── stats ─────────────────────────────────────────────────────────────────

  const loadStats = useCallback(async () => {
    try {
      const { ok, d } = await apiFetch(`${MAIN_API}/stats/`);
      if (ok) setStats(d as unknown as Stats);
    } catch (_) {}
  }, []);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  // ── search ────────────────────────────────────────────────────────────────

  const doSearch = useCallback(async () => {
    if (!query.trim()) return toast("Enter a search query.", "err");
    setSearchBusy(true);
    try {
      const { ok, d } = await apiFetch(`${MAIN_API}/search/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: query.trim(), top_k: topK }),
      });
      if (!ok) return toast((d.error as string) || "Search failed", "err");
      setResults((d.results as DocResult[]) || []);
      setActiveResult(null);
    } catch (e) {
      toast("Network error: " + e, "err");
    } finally {
      setSearchBusy(false);
    }
  }, [query, topK, toast]);

  // ── load doc ──────────────────────────────────────────────────────────────

  const loadDoc = useCallback(async () => {
    const key = lookupKey.trim();
    if (!key) return toast("Enter doc_id or chunk_id.", "err");
    const isNum = /^\d+$/.test(key);
    const qs = isNum
      ? `doc_id=${encodeURIComponent(key)}`
      : `chunk_id=${encodeURIComponent(key)}`;
    try {
      const { ok, d } = await apiFetch(`${MAIN_API}/document/?${qs}`);
      if (!ok) return toast((d.error as string) || "Not found", "err");
      const doc = d.document as DocResult;
      setContent(doc.content || "");
      setDocType(doc.doc_type || "");
      setDepartment(doc.department || "");
      setTopic(doc.topic || "");
      toast(
        "Loaded " + (isNum ? `doc_id=${doc.doc_id}` : `chunk_id=${doc.chunk_id}`),
        "info"
      );
    } catch (e) {
      toast("Network error: " + e, "err");
    }
  }, [lookupKey, toast]);

  // ── update ────────────────────────────────────────────────────────────────

  const doUpdate = useCallback(async () => {
    const key = lookupKey.trim();
    if (!key) return toast("Enter doc_id or chunk_id first.", "err");
    if (content.trim().length < 11)
      return toast("Content must be at least 11 characters.", "err");
    const isNum = /^\d+$/.test(key);
    const body: Record<string, unknown> = {
      content: content.trim(),
      doc_type: docType.trim() || null,
      topic: topic.trim() || null,
      department: department || null,
      regenerate_embedding: regen,
    };
    if (isNum) body.doc_id = parseInt(key, 10);
    else body.chunk_id = key;

    setUpdateBusy(true);
    setUpdateResult(null);
    try {
      const { ok, d } = await apiFetch(`${MAIN_API}/update/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!ok) return toast((d.error as string) || "Update failed", "err");
      toast(
        `Updated ${(d.embedding_regenerated as boolean) ? "(embedding regenerated)" : ""}`,
        "ok"
      );
      setUpdateResult({
        before: d.before as DocResult,
        after: d.after as DocResult,
      });
    } catch (e) {
      toast("Network error: " + e, "err");
    } finally {
      setUpdateBusy(false);
    }
  }, [lookupKey, content, docType, topic, department, regen, toast]);

  // ── delete ────────────────────────────────────────────────────────────────

  const doDelete = useCallback(async () => {
    const key = lookupKey.trim();
    if (!key) return toast("Enter or load doc_id or chunk_id first.", "err");

    if (!window.confirm(`Are you sure you want to permanently delete document "${key}"?`)) {
      return;
    }

    const isNum = /^\d+$/.test(key);
    const body: Record<string, unknown> = {};
    if (isNum) body.doc_id = parseInt(key, 10);
    else body.chunk_id = key;

    setDeleteBusy(true);
    try {
      const { ok, d } = await apiFetch(`${MAIN_API}/delete/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!ok) return toast((d.error as string) || "Delete failed", "err");

      toast(`Deleted document "${key}" (doc_id=${d.doc_id})`, "ok");
      setLookupKey("");
      setContent("");
      setDocType("");
      setTopic("");
      setDepartment("");
      setUpdateResult(null);
      loadStats();
    } catch (e) {
      toast("Network error: " + e, "err");
    } finally {
      setDeleteBusy(false);
    }
  }, [lookupKey, toast, loadStats]);

  // ── handle image upload ──────────────────────────────────────────────────

  const handleImageChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      setNewImage(null);
      setNewImagePreview("");
      return;
    }

    // Validate file type
    if (!file.type.startsWith("image/")) {
      toast("Please select a valid image file.", "err");
      return;
    }

    // Validate file size (max 10MB)
    if (file.size > 10 * 1024 * 1024) {
      toast("Image size must be less than 10MB.", "err");
      return;
    }

    setNewImage(file);
    
    // Create preview
    const reader = new FileReader();
    reader.onloadend = () => {
      setNewImagePreview(reader.result as string);
    };
    reader.readAsDataURL(file);
  }, [toast]);

  const removeImage = useCallback(() => {
    setNewImage(null);
    setNewImagePreview("");
  }, []);

  // ── create ────────────────────────────────────────────────────────────────

  const doCreate = useCallback(async () => {
    const isNotice = newDocType === "notices";
    const isPriority = newDocType === "priority_documents";
    const autoChunkId = isNotice || isPriority;
    
    const chunk_id = autoChunkId ? "" : newChunkId.trim();
    if (!autoChunkId && !chunk_id)
      return toast("chunk_id is required.", "err");
    
    // Allow empty content if image is provided
    if (!newImage && newContent.trim().length < 11)
      return toast("Content must be at least 11 characters, or provide an image.", "err");
    
    // If only image provided (no text content), that's OK
    if (newImage && newContent.trim().length === 0) {
      // Image will be processed and text will be extracted by backend
    }
    
    setAddBusy(true);
    setAddResult(
      '<div style="color:#94a3b8;text-align:center;padding:20px">⏳ Processing' + 
      (newImage ? ' image & extracting text' : '') + '…</div>'
    );
    
    try {
      let body: Record<string, unknown>;
      let headers: Record<string, string>;
      
      // If image is provided, use FormData for multipart upload
      if (newImage) {
        const formData = new FormData();
        formData.append("image", newImage);
        if (chunk_id) formData.append("chunk_id", chunk_id);
        if (newContent.trim()) formData.append("content", newContent.trim());
        formData.append("doc_type", newDocType);
        if (newTopic.trim()) formData.append("topic", newTopic.trim());
        if (newDepartment) formData.append("department", newDepartment);
        if (newMeta.trim()) formData.append("meta", newMeta.trim());
        formData.append("source_file", "admin_panel");
        formData.append("num_questions", String(newNumQuestions));
        
        const response = await fetch(`${MAIN_API}/create/`, {
          method: "POST",
          credentials: 'include',
          body: formData,
        });
        const d = await response.json();
        
        if (!response.ok) {
          setAddResult("");
          return toast((d.error as string) || "Create failed", "err");
        }
        
        handleCreateSuccess(d);
        return;
      }
      
      // Otherwise, use JSON for text-only
      body = {
        chunk_id,
        content: newContent.trim(),
        doc_type: newDocType,
        topic: newTopic.trim() || null,
        department: newDepartment || null,
        meta: newMeta.trim() || null,
        source_file: "admin_panel",
        num_questions: newNumQuestions,
      };
      
      const { ok, d } = await apiFetch(`${MAIN_API}/create/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!ok) {
        setAddResult("");
        return toast((d.error as string) || "Create failed", "err");
      }
      
      handleCreateSuccess(d);
    } catch (e) {
      toast("Network error: " + e, "err");
      setAddResult("");
    } finally {
      setAddBusy(false);
    }
  }, [newDocType, newChunkId, newContent, newTopic, newDepartment, newMeta, newNumQuestions, newImage, toast, loadStats]);

  const handleCreateSuccess = useCallback((d: Record<string, unknown>) => {
    const xlat = d.translation_performed ? " · translated Bengali→English" : "";
    const metaExtracted = d.metadata_extraction_success ? " · LLM extracted" : "";
    const imageExtracted = d.image_text_extracted ? " · 🖼️ image text extracted" : "";
    const dateInfo = d.context_added_date
      ? ` · ${d.context_added_date} ${d.context_added_time} BST`
      : "";
    const noticeInfo = d.inserted_into_notices || d.synced_to_notices
      ? ` · notice_id=${d.notice_id}`
      : "";
    const priorityInfo = d.added_to_priority
      ? " · ⭐ added to priority list"
      : "";
    const temporalInfo = d.temporal_analysis_performed ? " · ⏰ temporal analyzed" : "";
    toast(`Created doc_id=${d.doc_id}${xlat}${imageExtracted}${metaExtracted}${dateInfo}${noticeInfo}${priorityInfo}${temporalInfo}`, "ok");
    
    // Show both embedding content and stored content
    const embeddingContent = d.embedding_content || "";
    const storedContent = (d.document as { content?: string })?.content || d.stored_content || "";
    
    // Parse temporal analysis
    const temporalAnalysis = d.temporal_analysis as Record<string, any> | null;
    
    // Build temporal analysis display
    let temporalDisplay = "";
    if (temporalAnalysis && typeof temporalAnalysis === 'object') {
      const temporalJson = JSON.stringify(temporalAnalysis, null, 2);
      temporalDisplay = `
        <div style="margin-bottom:14px">
          <div style="font-size:11px;color:#f59e0b;font-weight:600;margin-bottom:6px;text-transform:uppercase;letter-spacing:0.5px">
            ⏰ Temporal Analysis
          </div>
          <div style="background:#0f172a;border:1px solid #334155;border-radius:8px;padding:10px;font-size:12px">
            ${temporalAnalysis.valid_from ? `
              <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #334155">
                <span style="color:#94a3b8;font-weight:600">Valid From:</span>
                <span style="color:#e2e8f0">${esc(temporalAnalysis.valid_from)}</span>
              </div>
            ` : ''}
            ${temporalAnalysis.valid_until ? `
              <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #334155">
                <span style="color:#94a3b8;font-weight:600">Valid Until:</span>
                <span style="color:#e2e8f0">${esc(temporalAnalysis.valid_until)}</span>
              </div>
            ` : ''}
            ${temporalAnalysis.temporal_type ? `
              <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #334155">
                <span style="color:#94a3b8;font-weight:600">Type:</span>
                <span style="color:#e2e8f0">${esc(temporalAnalysis.temporal_type)}</span>
              </div>
            ` : ''}
            ${temporalAnalysis.urgency_level ? `
              <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #334155">
                <span style="color:#94a3b8;font-weight:600">Urgency:</span>
                <span style="color:#e2e8f0">${esc(temporalAnalysis.urgency_level)}</span>
              </div>
            ` : ''}
            ${temporalAnalysis.is_active !== undefined ? `
              <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #334155">
                <span style="color:#94a3b8;font-weight:600">Active:</span>
                <span style="color:${temporalAnalysis.is_active ? '#22c55e' : '#ef4444'}">${temporalAnalysis.is_active ? '✓ Yes' : '✗ No'}</span>
              </div>
            ` : ''}
            
            <details style="margin-top:10px">
              <summary style="cursor:pointer;color:#94a3b8;font-size:11px;padding:6px 0;user-select:none">
                📋 View Complete JSON
              </summary>
              <div style="background:#0b1220;border:1px solid #334155;border-radius:6px;padding:10px;margin-top:8px;font-family:monospace;font-size:11px;white-space:pre-wrap;word-break:break-word;max-height:300px;overflow:auto;line-height:1.6;color:#22c55e">
                ${esc(temporalJson)}
              </div>
            </details>
          </div>
        </div>
      `;
    }
    
    setAddResult(
      `<div style="background:#1e293b;border:1px solid #334155;border-radius:10px;padding:12px">
        <div style="font-size:12px;color:#94a3b8;margin-bottom:10px">
          doc_id: ${esc(d.doc_id)} · chunk_id: <b>${esc(d.chunk_id)}</b>
          ${d.image_text_extracted ? ' · <span style="color:#a78bfa">🖼️ Image Text Extracted</span>' : ''}
          ${d.metadata_extraction_success ? ' · <span style="color:#22c55e">✓ LLM Metadata Extracted</span>' : ''}
          ${d.added_to_priority ? ' · <span style="color:#38bdf8">⭐ Added to Priority List</span>' : ''}
          ${d.synced_to_notices ? ' · <span style="color:#22c55e">📢 Synced to Notices</span>' : ''}
          ${d.temporal_analysis_performed ? ' · <span style="color:#f59e0b">⏰ Temporal Analyzed</span>' : ''}
        </div>
        
        ${temporalDisplay}
        
        ${embeddingContent ? `
        <div style="margin-bottom:14px">
          <div style="font-size:11px;color:#38bdf8;font-weight:600;margin-bottom:6px;text-transform:uppercase;letter-spacing:0.5px">
            🔍 Embedding Content (Used for Search)
          </div>
          <div style="background:#0f172a;border:1px solid #334155;border-radius:8px;padding:10px;font-size:12px;white-space:pre-wrap;font-family:monospace;max-height:180px;overflow:auto;line-height:1.6">
            ${esc(embeddingContent)}
          </div>
        </div>
        ` : ''}
        
        <div>
          <div style="font-size:11px;color:#94a3b8;font-weight:600;margin-bottom:6px;text-transform:uppercase;letter-spacing:0.5px">
            💾 Stored Content (Saved in Database)
          </div>
          <div style="background:#0f172a;border:1px solid #334155;border-radius:8px;padding:10px;font-size:12px;white-space:pre-wrap;font-family:monospace;max-height:180px;overflow:auto;line-height:1.6">
            ${esc(storedContent)}
          </div>
        </div>
      </div>`
    );
    loadStats();
    
    // Clear form including image
    setNewImage(null);
    setNewImagePreview("");
  }, [loadStats]);

  // ── captains ──────────────────────────────────────────────────────────────

  const loadCaptains = useCallback(async () => {
    setCaptainsBusy(true);
    try {
      const params = new URLSearchParams();
      params.set("active_only", showInactive ? "false" : "true");
      if (filterDept) params.set("department", filterDept);
      if (filterShift) params.set("shift", filterShift);
      if (filterSemester) params.set("semester", filterSemester);
      const { ok, d } = await apiFetch(
        `${API}/captains/?${params.toString()}`
      );
      if (!ok) return toast((d.error as string) || "Load failed", "err");
      setCaptains((d.captains as Captain[]) || []);
      setCaptainsLoaded(true);
    } catch (e) {
      toast("Network error: " + e, "err");
    } finally {
      setCaptainsBusy(false);
    }
  }, [filterDept, filterShift, filterSemester, showInactive, toast]);

  const saveCaptain = useCallback(async () => {
    if (!capName.trim()) return toast("captain_name is required.", "err");
    setCapSaveBusy(true);
    try {
      if (capEditId !== null) {
        // Update
        const body: Record<string, unknown> = { captain_id: capEditId };
        if (capName.trim()) body.captain_name = capName.trim();
        if (capStudentId.trim()) body.student_id = capStudentId.trim();
        if (capPhone.trim()) body.phone = capPhone.trim();
        if (capEmail.trim()) body.email = capEmail.trim();
        if (capSession.trim()) body.session_year = capSession.trim();
        const { ok, d } = await apiFetch(`${API}/captains/update/`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!ok) return toast((d.error as string) || "Update failed", "err");
        toast("Captain updated!", "ok");
      } else {
        // Create
        if (!capDept) return toast("Department is required.", "err");
        const body: Record<string, unknown> = {
          department: capDept,
          shift: capShift,
          semester: parseInt(capSemester, 10),
          captain_rank: capRank,
          captain_name: capName.trim(),
        };
        if (capStudentId.trim()) body.student_id = capStudentId.trim();
        if (capPhone.trim()) body.phone = capPhone.trim();
        if (capEmail.trim()) body.email = capEmail.trim();
        if (capSession.trim()) body.session_year = capSession.trim();
        const { ok, d } = await apiFetch(`${API}/captains/create/`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!ok) return toast((d.error as string) || "Create failed", "err");
        toast("Captain saved!", "ok");
      }
      // Reset form
      setCapEditId(null);
      setCapName("");
      setCapStudentId("");
      setCapPhone("");
      setCapEmail("");
      setCapSession("");
      setCapDept("");
      setCapShift("Day");
      setCapSemester("1");
      setCapRank(1);
      loadCaptains();
    } catch (e) {
      toast("Network error: " + e, "err");
    } finally {
      setCapSaveBusy(false);
    }
  }, [
    capEditId, capDept, capShift, capSemester, capRank, capName,
    capStudentId, capPhone, capEmail, capSession, toast, loadCaptains,
  ]);

  const editCaptain = useCallback((c: Captain) => {
    setCapEditId(c.captain_id);
    setCapDept(c.department);
    setCapShift(c.shift);
    setCapSemester(String(c.semester));
    setCapRank(c.captain_rank ?? 1);
    setCapName(c.captain_name);
    setCapStudentId(c.student_id || "");
    setCapPhone(c.phone || "");
    setCapEmail(c.email || "");
    setCapSession(c.session_year || "");
  }, []);

  const deactivateCaptain = useCallback(
    async (captain_id: number, name: string) => {
      if (!window.confirm(`Deactivate "${name}"?`)) return;
      try {
        const { ok, d } = await apiFetch(`${API}/captains/deactivate/`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ captain_id }),
        });
        if (!ok) return toast((d.error as string) || "Failed", "err");
        toast("Captain deactivated.", "ok");
        loadCaptains();
      } catch (e) {
        toast("Network error: " + e, "err");
      }
    },
    [toast, loadCaptains]
  );

  // Auto-load captains when switching to captain tab
  // ── unanswered queries ──────────────────────────────────────────────

  const loadUnansweredQueries = useCallback(async (statusOverride?: string) => {
    setUqBusy(true);
    try {
      const status = statusOverride !== undefined ? statusOverride : uqStatusFilter;
      const qs = status ? `?status=${encodeURIComponent(status)}` : "";
      const { ok, d } = await apiFetch(`${API}/unanswered-queries/${qs}`);
      if (!ok) return toast((d.error as string) || "Load failed", "err");
      setUqList((d.queries as UnansweredQuery[]) || []);
      setUqLoaded(true);
    } catch (e) {
      toast("Network error: " + e, "err");
    } finally {
      setUqBusy(false);
    }
  }, [uqStatusFilter, toast]);

  const handleUqImageChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) { toast("Please select an image file.", "err"); return; }
    if (file.size > 10 * 1024 * 1024) { toast("Image size must be less than 10MB.", "err"); return; }
    setUqImage(file);
    const reader = new FileReader();
    reader.onloadend = () => setUqImagePreview(reader.result as string);
    reader.readAsDataURL(file);
  }, [toast]);

  const removeUqImage = useCallback(() => { setUqImage(null); setUqImagePreview(""); }, []);

  const submitUnansweredAnswer = useCallback(async () => {
    if (!uqSelectedId) return toast("Select a query first.", "err");
    // chunk_id is always auto-generated by the backend (answer-{uuid})
    if (!uqImage && uqContent.trim().length < 11)
      return toast("Content must be at least 11 characters, or provide an image.", "err");

    setUqSubmitBusy(true);
    setUqAnswerResult(
      '<div style="color:#94a3b8;text-align:center;padding:20px">' +
      (uqImage ? " image & extracting text" : "") +
      "⏳ Processing…</div>"
    );

    try {
      let createOk: boolean;
      let createD: Record<string, unknown>;

      if (uqImage) {
        const formData = new FormData();
        formData.append("image", uqImage);
        // chunk_id omitted — backend auto-generates answer-{uuid}
        if (uqContent.trim()) formData.append("content", uqContent.trim());
        formData.append("doc_type", uqDocType);
        if (uqTopic.trim()) formData.append("topic", uqTopic.trim());
        if (uqDepartment) formData.append("department", uqDepartment);
        if (uqMeta.trim()) formData.append("meta", uqMeta.trim());
        formData.append("source_file", "admin_unanswered");
        formData.append("num_questions", String(uqNumQuestions));
        const resp = await fetch(`${MAIN_API}/create/`, {
          method: "POST", credentials: "include", body: formData,
        });
        createD = await resp.json();
        createOk = resp.ok;
      } else {
        const body = {
          // chunk_id omitted — backend auto-generates answer-{uuid}
          content: uqContent.trim(),
          doc_type: uqDocType,
          topic: uqTopic.trim() || null,
          department: uqDepartment || null,
          meta: uqMeta.trim() || null,
          source_file: "admin_unanswered",
          num_questions: uqNumQuestions,
        };
        const r = await apiFetch(`${MAIN_API}/create/`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        createOk = r.ok; createD = r.d;
      }

      if (!createOk) {
        const errMsg = (createD.error as string) || "Create failed";
        toast(errMsg, "err");
        setUqAnswerResult(`<div style="color:#ef4444;padding:10px">${errMsg}</div>`);
        return;
      }

      // Mark the unanswered query as success
      await apiFetch(`${API}/unanswered-queries/mark-success/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query_id: uqSelectedId,
          doc_id: createD.doc_id,
          chunk_id: createD.chunk_id,
        }),
      });

      // Same success display as handleCreateSuccess
      const xlat = createD.translation_performed ? " · translated Bengali→English" : "";
      const metaExtracted = createD.metadata_extraction_success ? " · LLM extracted" : "";
      const imgExtracted = createD.image_text_extracted ? " · image text extracted" : "";
      const dateInfo = createD.context_added_date
        ? ` · ${createD.context_added_date} ${createD.context_added_time} BST` : "";
      const noticeInfo = createD.inserted_into_notices || createD.synced_to_notices
        ? ` · notice_id=${createD.notice_id}` : "";
      toast(
        `Query #${uqSelectedId} success. doc_id=${createD.doc_id}${xlat}${imgExtracted}${metaExtracted}${dateInfo}${noticeInfo}`,
        "ok"
      );

      const embeddingContent = (createD.embedding_content as string) || "";
      const storedContent =
        (createD.document as { content?: string })?.content ||
        (createD.stored_content as string) || "";
      const temporalAnalysis = createD.temporal_analysis as Record<string, unknown> | null;
      let temporalDisplay = "";
      if (temporalAnalysis && typeof temporalAnalysis === "object") {
        const tj = JSON.stringify(temporalAnalysis, null, 2);
        temporalDisplay =
          `<div style="margin-bottom:12px">` +
          `<div style="font-size:11px;color:#f59e0b;font-weight:600;margin-bottom:4px">Temporal Analysis</div>` +
          `<pre style="background:#0f172a;border:1px solid #334155;border-radius:8px;padding:10px;` +
          `font-size:11px;max-height:140px;overflow:auto;color:#22c55e;margin:0">${esc(tj)}</pre></div>`;
      }

      setUqAnswerResult(
        `<div style="background:#1e293b;border:1px solid #334155;border-radius:10px;padding:12px">` +
        `<div style="font-size:12px;color:#94a3b8;margin-bottom:10px">` +
        `Query #${uqSelectedId} marked success &middot; ` +
        `doc_id: ${esc(String(createD.doc_id))} &middot; chunk_id: <b>${esc(String(createD.chunk_id))}</b>` +
        `${createD.metadata_extraction_success ? ' &middot; <span style="color:#22c55e">LLM Metadata</span>' : ''}` +
        `${createD.temporal_analysis_performed ? ' &middot; <span style="color:#f59e0b">Temporal</span>' : ''}` +
        `</div>${temporalDisplay}` +
        (embeddingContent
          ? `<div style="margin-bottom:10px"><div style="font-size:11px;color:#38bdf8;font-weight:600;margin-bottom:4px">Embedding Content</div>` +
            `<div style="background:#0f172a;border:1px solid #334155;border-radius:8px;padding:10px;font-size:12px;` +
            `white-space:pre-wrap;font-family:monospace;max-height:160px;overflow:auto;line-height:1.6">${esc(embeddingContent)}</div></div>`
          : "") +
        `<div><div style="font-size:11px;color:#94a3b8;font-weight:600;margin-bottom:4px">Stored Content</div>` +
        `<div style="background:#0f172a;border:1px solid #334155;border-radius:8px;padding:10px;font-size:12px;` +
        `white-space:pre-wrap;font-family:monospace;max-height:160px;overflow:auto;line-height:1.6">${esc(storedContent)}</div></div>` +
        `</div>`
      );

      setUqSelectedId(null); setUqSelectedQuery("");
      setUqContent(""); setUqDocType("documents");
      setUqTopic(""); setUqDepartment(""); setUqMeta(""); setUqNumQuestions(10);
      setUqImage(null); setUqImagePreview("");
      loadStats();
      loadUnansweredQueries();
    } catch (e) {
      toast("Network error: " + e, "err");
      setUqAnswerResult("");
    } finally {
      setUqSubmitBusy(false);
    }
  }, [
    uqSelectedId, uqDocType, uqContent, uqTopic, uqDepartment,
    uqMeta, uqNumQuestions, uqImage, toast, loadStats, loadUnansweredQueries,
  ]);

  const switchTab = (t: Tab) => {
    setTab(t);
    if (t === "captain") loadCaptains();
    if (t === "priority") loadPriorityDocs();
    if (t === "unanswered") loadUnansweredQueries();
  };

  // ── priority documents ────────────────────────────────────────────────────

  const loadPriorityDocs = useCallback(async () => {
    setPriorityBusy(true);
    try {
      const { ok, d } = await apiFetch(`${API}/priority-docs/?active_only=true`);
      if (!ok) return toast((d.error as string) || "Load failed", "err");
      setPriorityDocs((d.priority_documents as PriorityDoc[]) || []);
      setPriorityLoaded(true);
    } catch (e) {
      toast("Network error: " + e, "err");
    } finally {
      setPriorityBusy(false);
    }
  }, [toast]);

  const searchForPriority = useCallback(async () => {
    if (!prioritySearchQuery.trim()) return toast("Enter search query", "err");
    setPrioritySearchBusy(true);
    try {
      const query = prioritySearchQuery.trim();
      
      // Check if it's a direct lookup (doc_id or chunk_id)
      const isDocId = /^\d+$/.test(query);
      const isChunkId = !isDocId && query.length > 3;
      
      if (isDocId || (isChunkId && query.includes('_'))) {
        // Direct document lookup
        const qs = isDocId
          ? `doc_id=${encodeURIComponent(query)}`
          : `chunk_id=${encodeURIComponent(query)}`;
        
        const { ok, d } = await apiFetch(`${MAIN_API}/document/?${qs}`);
        if (!ok) {
          // If direct lookup fails, fall back to semantic search
          const { ok: searchOk, d: searchD } = await apiFetch(`${MAIN_API}/search/`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ query, top_k: 10 }),
          });
          if (!searchOk) return toast((searchD.error as string) || "Search failed", "err");
          setPrioritySearchResults((searchD.results as DocResult[]) || []);
        } else {
          // Direct lookup successful
          const doc = d.document as DocResult;
          setPrioritySearchResults([doc]);
          toast(`Found: ${isDocId ? 'doc_id' : 'chunk_id'}=${query}`, "info");
        }
      } else {
        // Semantic search
        const { ok, d } = await apiFetch(`${MAIN_API}/search/`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query, top_k: 10 }),
        });
        if (!ok) return toast((d.error as string) || "Search failed", "err");
        setPrioritySearchResults((d.results as DocResult[]) || []);
      }
    } catch (e) {
      toast("Network error: " + e, "err");
    } finally {
      setPrioritySearchBusy(false);
    }
  }, [prioritySearchQuery, toast]);

  const addToPriority = useCallback(async () => {
    if (!selectedDocForPriority) return toast("Select a document first", "err");
    try {
      const { ok, d } = await apiFetch(`${API}/priority-docs/add/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          doc_id: selectedDocForPriority.doc_id,
          priority_order: priorityOrder,
          reason: priorityReason.trim() || null,
        }),
      });
      if (!ok) return toast((d.error as string) || "Failed to add", "err");
      toast("Added to priority list!", "ok");
      setSelectedDocForPriority(null);
      setPrioritySearchResults([]);
      setPrioritySearchQuery("");
      setPriorityReason("");
      loadPriorityDocs();
    } catch (e) {
      toast("Network error: " + e, "err");
    }
  }, [selectedDocForPriority, priorityOrder, priorityReason, toast, loadPriorityDocs]);

  const removePriority = useCallback(
    async (priority_id: number, chunk_id: string) => {
      if (!window.confirm(`Remove "${chunk_id}" from priority list?`)) return;
      try {
        const { ok, d } = await apiFetch(`${API}/priority-docs/remove/`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ priority_id }),
        });
        if (!ok) return toast((d.error as string) || "Failed", "err");
        toast("Removed from priority list", "ok");
        loadPriorityDocs();
      } catch (e) {
        toast("Network error: " + e, "err");
      }
    },
    [toast, loadPriorityDocs]
  );

  const updatePriorityOrder = useCallback(
    async (priority_id: number, new_order: number) => {
      try {
        const { ok, d } = await apiFetch(`${API}/priority-docs/update-order/`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ priority_id, priority_order: new_order }),
        });
        if (!ok) return toast((d.error as string) || "Failed", "err");
        toast("Priority order updated", "ok");
        loadPriorityDocs();
      } catch (e) {
        toast("Network error: " + e, "err");
      }
    },
    [toast, loadPriorityDocs]
  );

  // ── styling constants ─────────────────────────────────────────────────────

  const S = {
    panel: {
      background: "#1e293b",
      border: "1px solid #334155",
      borderRadius: 12,
      display: "flex",
      flexDirection: "column" as const,
      overflow: "hidden",
    },
    paneH2: {
      fontSize: 15,
      margin: 0,
      padding: "12px 16px",
      borderBottom: "1px solid #334155",
      background: "#273449",
      display: "flex",
      alignItems: "center",
      gap: 8,
    },
    body: { padding: 16, overflow: "auto" as const, flex: 1 },
    field: { marginBottom: 12 },
    label: {
      display: "block",
      fontSize: 12,
      color: "#94a3b8",
      marginBottom: 4,
      fontWeight: 600,
    },
    input: {
      width: "100%",
      background: "#0f172a",
      color: "#e2e8f0",
      border: "1px solid #334155",
      borderRadius: 8,
      padding: "9px 11px",
      fontSize: 14,
      fontFamily: "inherit",
      outline: "none",
    },
    select: {
      width: "100%",
      background: "#0f172a",
      color: "#e2e8f0",
      border: "1px solid #334155",
      borderRadius: 8,
      padding: "9px 11px",
      fontSize: 14,
      fontFamily: "inherit",
      outline: "none",
    },
    textarea: {
      width: "100%",
      background: "#0f172a",
      color: "#e2e8f0",
      border: "1px solid #334155",
      borderRadius: 8,
      padding: "9px 11px",
      fontSize: 13,
      fontFamily: "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace",
      minHeight: 100,
      resize: "vertical" as const,
      outline: "none",
    },
    btn: {
      cursor: "pointer",
      border: "none",
      borderRadius: 8,
      padding: "9px 16px",
      fontSize: 14,
      fontWeight: 600,
      background: "#38bdf8",
      color: "#0b1220",
    },
    btnSecondary: {
      cursor: "pointer",
      border: "1px solid #334155",
      borderRadius: 8,
      padding: "9px 16px",
      fontSize: 14,
      fontWeight: 600,
      background: "#273449",
      color: "#e2e8f0",
    },
    btnDanger: {
      cursor: "pointer",
      border: "1px solid #7f1d1d",
      borderRadius: 8,
      padding: "6px 12px",
      fontSize: 12,
      fontWeight: 600,
      background: "#450a0a",
      color: "#fca5a5",
    },
    btnEdit: {
      cursor: "pointer",
      border: "1px solid #334155",
      borderRadius: 8,
      padding: "6px 12px",
      fontSize: 12,
      fontWeight: 600,
      background: "#273449",
      color: "#e2e8f0",
    },
    row: { display: "flex", gap: 10, marginBottom: 12, alignItems: "flex-end" },
    two: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 },
    three: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 },
    muted: { color: "#94a3b8" },
  };

  // Load Google Sign-In SDK
  useEffect(() => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => {
      setGoogleLoaded(true);
    };
    document.body.appendChild(script);

    return () => {
      if (document.body.contains(script)) {
        document.body.removeChild(script);
      }
    };
  }, []);

  // Check authentication status on mount
  useEffect(() => {
    const checkAuth = async () => {
      setIsAuthBusy(true);
      try {
        const res = await fetch(`${BACKEND}/admin-panel/api/auth/status/`, {
          credentials: 'include', // Important: include cookies
        });
        const data = await res.json();
        if (res.ok && data.authenticated) {
          setIsAuthenticated(true);
          setUserEmail(data.email || '');
        } else {
          setIsAuthenticated(false);
        }
      } catch (err) {
        setIsAuthenticated(false);
      } finally {
        setIsAuthBusy(false);
      }
    };
    checkAuth();
  }, []);

  // Handle Google Sign-In callback
  const handleGoogleCallback = useCallback(async (response: any) => {
    setIsAuthBusy(true);
    setAuthError('');
    
    try {
      const res = await fetch(`${BACKEND}/admin-panel/api/auth/google-login/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        credentials: 'include', // Important: include cookies
        body: JSON.stringify({
          id_token: response.credential
        })
      });

      const data = await res.json();

      if (res.ok && data.success) {
        setIsAuthenticated(true);
        setUserEmail(data.email);
        toast('Login successful!', 'ok');
      } else {
        setAuthError(data.error || 'Login failed');
        toast(data.error || 'Login failed', 'err');
      }
    } catch (err) {
      setAuthError('Network error. Please try again.');
      toast('Network error', 'err');
    } finally {
      setIsAuthBusy(false);
    }
  }, [toast]);

  // Initialize Google Sign-In: also re-run when SDK loads after the button div is already mounted
  useEffect(() => {
    if (googleLoaded && !isAuthenticated && !isAuthBusy && googleButtonRef.current) {
      try {
        googleButtonRef.current.innerHTML = '';
        (window as any).google.accounts.id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: handleGoogleCallback,
        });
        (window as any).google.accounts.id.renderButton(
          googleButtonRef.current,
          {
            theme: "filled_blue",
            size: "large",
            text: "signin_with",
            shape: "rectangular",
            width: 280,
          }
        );
      } catch (error) {
        console.error('Google Sign-In initialization error:', error);
        setAuthError('Failed to load Google Sign-In');
      }
    }
  }, [googleLoaded, isAuthenticated, isAuthBusy, handleGoogleCallback]);

  // Mobile responsive detection
  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth <= 768);
    };
    
    checkMobile();
    window.addEventListener('resize', checkMobile);
    
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  const handleLogout = async () => {
    try {
      await fetch(`${BACKEND}/admin-panel/api/auth/logout/`, {
        method: 'POST',
        credentials: 'include',
      });
      
      // Clear Google Sign-In state
      if ((window as any).google) {
        (window as any).google.accounts.id.disableAutoSelect();
      }
      
      setIsAuthenticated(false);
      setUserEmail('');
      toast('Logged out successfully', 'ok');
    } catch (err) {
      toast('Logout failed', 'err');
    }
  };

  if (isAuthBusy) {
    return (
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100vh", background: "#0f172a", color: "white", fontFamily: "system-ui, sans-serif" }}>
        <div style={{ fontSize: 16, color: "#94a3b8" }}>Loading...</div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100vh", background: "#0f172a", color: "white", fontFamily: "system-ui, sans-serif" }}>
        <div style={{ textAlign: "center", maxWidth: 400 }}>
          <h1 style={{ fontSize: 32, marginBottom: 12, fontWeight: 700 }}>CNPI Admin Panel</h1>
          <p style={{ color: "#94a3b8", marginBottom: 32, fontSize: 14 }}>
            Secure access with Google OAuth. Only authorized emails can access this panel.
          </p>
          
          {/* Google Sign-In Button */}
          <div 
            style={{ 
              display: "flex",
              justifyContent: "center",
              marginBottom: 16,
              minHeight: 44
            }}
          >
            {googleLoaded ? (
              <div ref={googleButtonRef} />
            ) : (
              <div style={{ color: "#94a3b8", fontSize: 14 }}>Loading Google Sign-In...</div>
            )}
          </div>

          {authError && <p style={{ color: "#ef4444", marginTop: 20, fontSize: 13 }}>{authError}</p>}
          
          <div style={{ marginTop: 40, padding: 20, background: "#1e293b", borderRadius: 8, border: "1px solid #334155" }}>
            <div style={{ fontSize: 12, color: "#94a3b8", lineHeight: 1.6 }}>
              <strong style={{ color: "#e2e8f0" }}>🔒 Security Features:</strong><br/>
              • No backend redirects - API-based flow<br/>
              • HTTPOnly cookies prevent XSS attacks<br/>
              • Secure HTTPS-only cookies in production<br/>
              • SameSite cookie protection against CSRF<br/>
              • Email whitelist authorization<br/>
              • Google token verification on backend
            </div>
          </div>
        </div>
        <Toaster toasts={toasts} />
      </div>
    );
  }

  // ── render ────────────────────────────────────────────────────────────────

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", overflow: "hidden", background: "#0f172a" }}>
      {/* HEADER */}
      <header
        style={{
          display: "flex",
          alignItems: "center",
          gap: isMobile ? 8 : 14,
          padding: isMobile ? "10px 12px" : "14px 20px",
          borderBottom: "1px solid #334155",
          background: "#1e293b",
          flexShrink: 0,
          flexWrap: isMobile ? "wrap" : "nowrap",
        }}
      >
        <h1 style={{ fontSize: isMobile ? 14 : 18, margin: 0, fontWeight: 600, width: isMobile ? "100%" : "auto", textAlign: isMobile ? "center" : "left" }}>
          CNPI RAG – Admin Panel
        </h1>
        <span
          style={{
            fontSize: isMobile ? 10 : 12,
            color: "#94a3b8",
            background: "#273449",
            padding: isMobile ? "2px 6px" : "3px 8px",
            borderRadius: 6,
            border: "1px solid #334155",
            margin: isMobile ? "0 auto" : 0,
          }}
        >
          documents table
        </span>
        <div style={{ 
          marginLeft: isMobile ? 0 : "auto", 
          display: "flex", 
          gap: isMobile ? 6 : 10, 
          alignItems: "center", 
          fontSize: isMobile ? 11 : 13, 
          color: "#94a3b8",
          width: isMobile ? "100%" : "auto",
          marginTop: isMobile ? 8 : 0,
          flexWrap: "wrap",
          justifyContent: isMobile ? "center" : "flex-start",
        }}>
          {stats && (
            <>
              <span>
                Total: <b style={{ color: "#e2e8f0" }}>{stats.total}</b>
              </span>
              {(stats.by_doc_type || []).slice(0, isMobile ? 2 : 3).map((t) => (
                <span key={t.doc_type}>
                  {t.doc_type}: <b style={{ color: "#e2e8f0" }}>{t.cnt}</b>
                </span>
              ))}
            </>
          )}
          <div style={{ 
            borderLeft: isMobile ? "none" : "1px solid #334155", 
            paddingLeft: isMobile ? 0 : 12, 
            marginLeft: isMobile ? 0 : 6, 
            display: "flex", 
            alignItems: "center", 
            gap: isMobile ? 6 : 10,
            width: isMobile ? "100%" : "auto",
            justifyContent: isMobile ? "center" : "flex-start",
            marginTop: isMobile ? 8 : 0,
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <div style={{ width: isMobile ? 24 : 28, height: isMobile ? 24 : 28, borderRadius: "50%", background: "#3b82f6", display: "flex", alignItems: "center", justifyContent: "center", fontSize: isMobile ? 11 : 12, fontWeight: 600, color: "white" }}>
                {userEmail.charAt(0).toUpperCase()}
              </div>
              {!isMobile && <span style={{ fontSize: 12, color: "#e2e8f0" }}>{userEmail}</span>}
            </div>
            <button
              onClick={handleLogout}
              style={{
                padding: isMobile ? "6px 10px" : "6px 12px",
                borderRadius: 6,
                border: "1px solid #334155",
                background: "#273449",
                color: "#e2e8f0",
                cursor: "pointer",
                fontSize: isMobile ? 11 : 12,
                fontWeight: 600,
                transition: "background 0.2s"
              }}
              onMouseOver={(e) => e.currentTarget.style.background = "#1e293b"}
              onMouseOut={(e) => e.currentTarget.style.background = "#273449"}
            >
              Logout
            </button>
          </div>
        </div>
      </header>

      {/* LAYOUT */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: isMobile ? "1fr" : "1.1fr 1fr",
          gap: isMobile ? 12 : 16,
          padding: isMobile ? 8 : 16,
          flex: 1,
          overflow: "auto",
        }}
      >
        {/* ── LEFT: Search ── */}
        <section style={S.panel}>
          <h2 style={S.paneH2}>🔍 Semantic Search</h2>
          <div style={S.body}>
            <div style={S.row}>
              <input
                style={{ ...S.input, flex: 1 }}
                type="text"
                placeholder="Ask a question / search content…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && doSearch()}
              />
              <select
                style={{ ...S.select, width: 90 }}
                value={topK}
                onChange={(e) => setTopK(parseInt(e.target.value, 10))}
              >
                {[5, 10, 15, 20].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
              <button
                style={{ ...S.btn, opacity: searchBusy ? 0.5 : 1 }}
                onClick={doSearch}
                disabled={searchBusy}
              >
                {searchBusy ? "…" : "Search"}
              </button>
            </div>
            <p style={{ fontSize: 12, color: "#94a3b8", marginBottom: 12, marginTop: -6 }}>
              Embeds your question and finds the closest document chunks by cosine similarity (pgvector).
            </p>

            {/* Results */}
            {results.length === 0 ? (
              <div style={{ color: "#94a3b8", textAlign: "center", padding: 30, fontSize: 13 }}>
                Results will appear here.
              </div>
            ) : (
              results.map((r, i) => {
                const metaObj =
                  r.meta
                    ? typeof r.meta === "string"
                      ? JSON.parse(r.meta || "{}")
                      : r.meta
                    : {};
                const metaStr = Object.keys(metaObj).length
                  ? JSON.stringify(metaObj, null, 2)
                  : "";
                return (
                  <div
                    key={i}
                    onClick={() => {
                      setActiveResult(i);
                      setLookupKey(r.chunk_id);
                      setTab("update");
                      // load doc
                      const key = r.chunk_id;
                      apiFetch(`${MAIN_API}/document/?chunk_id=${encodeURIComponent(key)}`).then(
                        ({ ok, d }) => {
                          if (!ok) return;
                          const doc = d.document as DocResult;
                          setContent(doc.content || "");
                          setDocType(doc.doc_type || "");
                          setDepartment(doc.department || "");
                          setTopic(doc.topic || "");
                        }
                      );
                    }}
                    style={{
                      background: "#273449",
                      border: `1px solid ${activeResult === i ? "#818cf8" : "#334155"}`,
                      borderRadius: 10,
                      padding: 12,
                      marginBottom: 10,
                      cursor: "pointer",
                      boxShadow: activeResult === i ? "0 0 0 2px rgba(129,140,248,.25)" : "none",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        fontSize: 12,
                        color: "#94a3b8",
                        marginBottom: 6,
                      }}
                    >
                      <span style={{ fontFamily: "monospace", color: "#e2e8f0" }}>
                        doc_id: {r.doc_id} · chunk_id: <b>{r.chunk_id}</b>
                      </span>
                      <span style={{ color: "#38bdf8", fontWeight: 600 }}>
                        score: {(r.score || 0).toFixed(4)}
                      </span>
                    </div>
                    <div
                      style={{
                        fontSize: 13,
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                        maxHeight: 100,
                        overflow: "auto",
                        fontFamily: "monospace",
                        lineHeight: 1.5,
                      }}
                    >
                      {r.content}
                    </div>
                    <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                      {r.doc_type && (
                        <span style={{ fontSize: 11, background: "#0f172a", border: "1px solid #334155", padding: "2px 7px", borderRadius: 6, color: "#94a3b8" }}>
                          type: {r.doc_type}
                        </span>
                      )}
                      {r.department && (
                        <span style={{ fontSize: 11, background: "#0f172a", border: "1px solid #334155", padding: "2px 7px", borderRadius: 6, color: "#94a3b8" }}>
                          dept: {r.department}
                        </span>
                      )}
                      {r.topic && (
                        <span style={{ fontSize: 11, background: "#0f172a", border: "1px solid #334155", padding: "2px 7px", borderRadius: 6, color: "#94a3b8" }}>
                          topic: {r.topic}
                        </span>
                      )}
                    </div>
                    {metaStr && (
                      <details style={{ marginTop: 8 }}>
                        <summary style={{ cursor: "pointer", fontSize: 12, color: "#94a3b8" }}>meta</summary>
                        <div style={{ fontSize: 11, color: "#94a3b8", fontFamily: "monospace", marginTop: 6, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                          {metaStr}
                        </div>
                      </details>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* ── RIGHT: Tabs ── */}
        <section style={S.panel}>
          {/* Tab bar */}
          <div
            style={{
              display: "flex",
              borderBottom: "1px solid #334155",
              background: "#273449",
              flexShrink: 0,
            }}
          >
            {(["update", "add", "captain", "priority", "unanswered"] as Tab[]).map((t) => {
              const labels: Record<Tab, string> = {
                update: "✏️ Update",
                add: "➕ Add New",
                captain: "🎖️ Captain",
                priority: "⭐ Priority",
                unanswered: "❓ Unanswered",
              };
              return (
                <button
                  key={t}
                  onClick={() => switchTab(t)}
                  style={{
                    flex: 1,
                    padding: 10,
                    border: "none",
                    background: "transparent",
                    color: tab === t ? "#e2e8f0" : "#94a3b8",
                    fontSize: 14,
                    fontWeight: 600,
                    cursor: "pointer",
                    borderBottom: tab === t ? "2px solid #38bdf8" : "2px solid transparent",
                  }}
                >
                  {labels[t]}
                </button>
              );
            })}
          </div>

          {/* ── TAB: Update ── */}
          {tab === "update" && (
            <div style={{ ...S.body, display: "flex", flexDirection: "column" }}>
              <div style={S.row}>
                <input
                  style={{ ...S.input, flex: 1 }}
                  type="text"
                  placeholder="doc_id or chunk_id"
                  value={lookupKey}
                  onChange={(e) => setLookupKey(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && loadDoc()}
                />
                <button style={S.btnSecondary} onClick={loadDoc}>
                  Load
                </button>
              </div>
              <p style={{ fontSize: 12, color: "#94a3b8", marginBottom: 12, marginTop: -6 }}>
                Enter a doc_id (number) or chunk_id (string) to load the current row, then edit & save.
              </p>

              <div style={S.field}>
                <label style={S.label}>
                  Content{" "}
                  <span style={{ color: "#94a3b8", fontWeight: 400 }}>
                    (min 11 chars – embedding regenerated on save)
                  </span>
                </label>
                <textarea
                  style={S.textarea}
                  placeholder="Document content…"
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                />
              </div>

              <div style={S.two}>
                <div style={S.field}>
                  <label style={S.label}>doc_type</label>
                  <input
                    style={S.input}
                    type="text"
                    placeholder="general"
                    value={docType}
                    onChange={(e) => setDocType(e.target.value)}
                  />
                </div>
                <div style={S.field}>
                  <label style={S.label}>department</label>
                  <select
                    style={S.select}
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                  >
                    <option value="">(none)</option>
                    {["CST", "ET", "ENT", "RAC", "FT", "MT", "Non-Tech", "General"].map(
                      (d) => <option key={d}>{d}</option>
                    )}
                  </select>
                </div>
              </div>

              <div style={S.field}>
                <label style={S.label}>topic</label>
                <input
                  style={S.input}
                  type="text"
                  placeholder="topic"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                />
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "#94a3b8", cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={regen}
                    onChange={(e) => setRegen(e.target.checked)}
                    style={{ width: "auto" }}
                  />
                  Regenerate embedding
                </label>
                <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
                  <button
                    style={S.btnSecondary}
                    onClick={() => {
                      setLookupKey(""); setContent(""); setDocType("");
                      setTopic(""); setDepartment(""); setUpdateResult(null);
                    }}
                  >
                    Clear
                  </button>
                  <button
                    style={{
                      ...S.btnSecondary,
                      background: "#450a0a",
                      color: "#fca5a5",
                      border: "1px solid #7f1d1d",
                      opacity: deleteBusy ? 0.5 : 1,
                    }}
                    onClick={doDelete}
                    disabled={deleteBusy}
                  >
                    {deleteBusy ? "…" : "Delete Row"}
                  </button>
                  <button
                    style={{ ...S.btn, opacity: updateBusy ? 0.5 : 1 }}
                    onClick={doUpdate}
                    disabled={updateBusy}
                  >
                    {updateBusy ? "…" : "Update Row"}
                  </button>
                </div>
              </div>

              {updateResult && (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 10 }}>
                  {["before", "after"].map((k) => {
                    const doc = updateResult[k as "before" | "after"];
                    return (
                      <div
                        key={k}
                        style={{
                          background: "#0f172a",
                          border: "1px solid #334155",
                          borderRadius: 8,
                          padding: 10,
                          fontSize: 12,
                          fontFamily: "monospace",
                          whiteSpace: "pre-wrap",
                          wordBreak: "break-word",
                          maxHeight: 160,
                          overflow: "auto",
                        }}
                      >
                        <div style={{ fontSize: 11, color: "#94a3b8", marginBottom: 6, textTransform: "uppercase" }}>
                          {k}
                        </div>
                        {doc
                          ? `doc_id: ${doc.doc_id}\nchunk_id: ${doc.chunk_id}\ndoc_type: ${doc.doc_type}\ndepartment: ${doc.department}\ntopic: ${doc.topic}\n\n${doc.content}`
                          : "(none)"}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ── TAB: Add New ── */}
          {tab === "add" && (
            <div style={{ ...S.body, display: "flex", flexDirection: "column" }}>
              <div style={S.field}>
                <label style={S.label}>
                  chunk_id{" "}
                  <span style={{ 
                    color: (newDocType === "notices" || newDocType === "priority_documents") ? "#22c55e" : "#f59e0b", 
                    fontWeight: 400 
                  }}>
                    {newDocType === "notices"
                      ? "(auto-generated for notices)"
                      : newDocType === "priority_documents"
                      ? "(auto-generated for priority docs)"
                      : "(required, must be unique)"}
                  </span>
                </label>
                <input
                  style={{ 
                    ...S.input, 
                    opacity: (newDocType === "notices" || newDocType === "priority_documents") ? 0.4 : 1 
                  }}
                  type="text"
                  placeholder={
                    newDocType === "notices" 
                      ? "Auto-generated (notice-ID)" 
                      : newDocType === "priority_documents"
                      ? "Auto-generated (priority-ID)"
                      : "e.g. manual_cst_1"
                  }
                  value={newChunkId}
                  onChange={(e) => setNewChunkId(e.target.value)}
                  disabled={newDocType === "notices" || newDocType === "priority_documents"}
                />
              </div>

              <div style={S.field}>
                <label style={S.label}>
                  Content{" "}
                  <span style={{ color: "#94a3b8", fontWeight: 400 }}>
                    (min 11 chars – Bengali auto-translated → English)
                  </span>
                </label>
                <textarea
                  style={S.textarea}
                  placeholder="New document content…"
                  value={newContent}
                  onChange={(e) => setNewContent(e.target.value)}
                />
              </div>

              <div style={S.field}>
                <label style={S.label}>
                  Image Upload{" "}
                  <span style={{ color: "#94a3b8", fontWeight: 400 }}>
                    (optional – Gemini will extract text from image)
                  </span>
                </label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleImageChange}
                  style={{
                    ...S.input,
                    padding: "8px 11px",
                    cursor: "pointer",
                  }}
                />
                {newImagePreview && (
                  <div style={{
                    marginTop: 10,
                    position: "relative",
                    display: "inline-block",
                  }}>
                    <img
                      src={newImagePreview}
                      alt="Preview"
                      style={{
                        maxWidth: "100%",
                        maxHeight: 200,
                        borderRadius: 8,
                        border: "1px solid #334155",
                      }}
                    />
                    <button
                      onClick={removeImage}
                      style={{
                        position: "absolute",
                        top: 8,
                        right: 8,
                        background: "#450a0a",
                        color: "#fca5a5",
                        border: "1px solid #7f1d1d",
                        borderRadius: 6,
                        padding: "4px 8px",
                        fontSize: 12,
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>

              <div style={S.two}>
                <div style={S.field}>
                  <label style={S.label}>
                    doc_type (Table Name)
                    {newDocType === "priority_documents" && (
                      <span style={{ color: "#38bdf8", fontWeight: 400, marginLeft: 6 }}>
                        ⭐ Will auto-add to priority list
                      </span>
                    )}
                  </label>
                  <select
                    style={{
                      ...S.select,
                      borderColor: newDocType === "priority_documents" ? "#38bdf8" : "#334155",
                    }}
                    value={newDocType}
                    onChange={(e) => {
                      setNewDocType(e.target.value);
                      if (e.target.value !== "notices") {
                        /* reset chunk id lock */
                      }
                    }}
                  >
                    {[
                      "documents",
                      "priority_documents",
                      "notices",
                      "buildings",
                      "departments",
                      "designations",
                      "exam_routines",
                      "facilities",
                      "future_plans",
                      "institutions",
                      "lab_assignments",
                      "labs",
                      "people",
                      "rooms",
                      "routine_classes",
                      "routines",
                      "subjects",
                    ].map((d) => (
                      <option key={d} value={d}>
                        {d === "priority_documents" ? "⭐ priority_documents" : d}
                      </option>
                    ))}
                  </select>
                  {newDocType === "priority_documents" && (
                    <div style={{ fontSize: 11, color: "#38bdf8", marginTop: 4, lineHeight: 1.5 }}>
                      💡 This document will be:<br/>
                      • Automatically added to the <b>priority list</b><br/>
                      • Synced to <b>notices table</b><br/>
                      • Retrieved in every query
                    </div>
                  )}
                </div>
                <div style={S.field}>
                  <label style={S.label}>department</label>
                  <select
                    style={S.select}
                    value={newDepartment}
                    onChange={(e) => setNewDepartment(e.target.value)}
                  >
                    <option value="">(none)</option>
                    {["CST", "ET", "ENT", "RAC", "FT", "MT", "Non-Tech", "General"].map(
                      (d) => <option key={d}>{d}</option>
                    )}
                  </select>
                </div>
              </div>

              <div style={S.field}>
                <label style={S.label}>topic</label>
                <input
                  style={S.input}
                  type="text"
                  placeholder="topic"
                  value={newTopic}
                  onChange={(e) => setNewTopic(e.target.value)}
                />
              </div>

              <div style={S.field}>
                <label style={S.label}>
                  Number of Questions for Embedding{" "}
                  <span style={{ color: "#999", fontSize: "0.9em" }}>
                    (min 5, max 30 — LLM generates these for semantic search)
                  </span>
                </label>
                <input
                  style={{ ...S.input, width: "120px" }}
                  type="number"
                  min="5"
                  max="30"
                  placeholder="10"
                  value={newNumQuestions}
                  onChange={(e) => setNewNumQuestions(Math.max(5, Math.min(30, parseInt(e.target.value) || 10)))}
                />
              </div>

              <div style={S.field}>
                <label style={S.label}>meta (JSON, optional)</label>
                <input
                  style={S.input}
                  type="text"
                  placeholder='{"key":"value"}'
                  value={newMeta}
                  onChange={(e) => setNewMeta(e.target.value)}
                />
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginBottom: 12 }}>
                <button
                  style={S.btnSecondary}
                  onClick={() => {
                    setNewChunkId(""); setNewContent(""); setNewDocType("documents");
                    setNewTopic(""); setNewDepartment(""); setNewMeta(""); setAddResult("");
                    setNewNumQuestions(10);
                    setNewImage(null); setNewImagePreview("");
                  }}
                >
                  Clear
                </button>
                <button
                  style={{ ...S.btn, opacity: addBusy ? 0.5 : 1 }}
                  onClick={doCreate}
                  disabled={addBusy}
                >
                  {addBusy ? "…" : "Create Document"}
                </button>
              </div>

              {addResult && (
                <div dangerouslySetInnerHTML={{ __html: addResult }} />
              )}
            </div>
          )}

          {/* ── TAB: Captain ── */}
          {tab === "captain" && (
            <div style={{ ...S.body, display: "flex", flexDirection: "column", gap: 0 }}>
              {/* Section 1: Form */}
              <div
                style={{
                  background: "#273449",
                  border: "1px solid #334155",
                  borderRadius: 10,
                  padding: 14,
                  marginBottom: 16,
                  flexShrink: 0,
                }}
              >
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: "#94a3b8",
                    marginBottom: 12,
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  {capEditId !== null ? (
                    <>
                      ✏️ Edit Captain{" "}
                      <span style={{ fontSize: 11, fontFamily: "monospace", color: "#38bdf8" }}>
                        #{capEditId}
                      </span>
                      <span style={{
                        fontSize: 11, fontWeight: 700, marginLeft: 6,
                        padding: "1px 6px", borderRadius: 4,
                        background: capRank === 1 ? "#0c4a6e" : "#2e1065",
                        border: capRank === 1 ? "1px solid #38bdf8" : "1px solid #a78bfa",
                        color: capRank === 1 ? "#38bdf8" : "#a78bfa",
                      }}>
                        {capRank === 1 ? "1st Captain" : "2nd Captain"}
                      </span>
                    </>
                  ) : (
                    "➕ Add Captain"
                  )}
                </div>

                {/* Row 1: dept / shift / semester / rank */}
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 10 }}>
                  <div style={S.field}>
                    <label style={S.label}>department</label>
                    <select
                      style={S.select}
                      value={capDept}
                      onChange={(e) => setCapDept(e.target.value)}
                      disabled={capEditId !== null}
                    >
                      <option value="">— select —</option>
                      {["CST", "ET", "ENT", "RAC", "FT", "MT"].map((d) => (
                        <option key={d}>{d}</option>
                      ))}
                    </select>
                  </div>
                  <div style={S.field}>
                    <label style={S.label}>shift</label>
                    <select
                      style={S.select}
                      value={capShift}
                      onChange={(e) => setCapShift(e.target.value)}
                      disabled={capEditId !== null}
                    >
                      <option>Day</option>
                      <option>Morning</option>
                    </select>
                  </div>
                  <div style={S.field}>
                    <label style={S.label}>semester</label>
                    <select
                      style={S.select}
                      value={capSemester}
                      onChange={(e) => setCapSemester(e.target.value)}
                      disabled={capEditId !== null}
                    >
                      {["1","2","3","4","5","6","7"].map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                  <div style={S.field}>
                    <label style={S.label}>rank <span style={{ color: "#ef4444" }}>*</span></label>
                    <select
                      style={{
                        ...S.select,
                        borderColor: capRank === 1 ? "#38bdf8" : "#a78bfa",
                        color: capRank === 1 ? "#38bdf8" : "#a78bfa",
                        fontWeight: 700,
                      }}
                      value={capRank}
                      onChange={(e) => setCapRank(Number(e.target.value) as 1 | 2)}
                      disabled={capEditId !== null}
                    >
                      <option value={1}>1st Captain</option>
                      <option value={2}>2nd Captain</option>
                    </select>
                  </div>
                </div>

                {/* Row 2: name + student_id */}
                <div style={S.two}>
                  <div style={S.field}>
                    <label style={S.label}>captain_name <span style={{ color: "#ef4444" }}>*</span></label>
                    <input
                      style={S.input}
                      type="text"
                      placeholder="Full name"
                      value={capName}
                      onChange={(e) => setCapName(e.target.value)}
                    />
                  </div>
                  <div style={S.field}>
                    <label style={S.label}>student_id</label>
                    <input
                      style={S.input}
                      type="text"
                      placeholder="optional"
                      value={capStudentId}
                      onChange={(e) => setCapStudentId(e.target.value)}
                    />
                  </div>
                </div>

                {/* Row 3: phone + email + session */}
                <div style={S.three}>
                  <div style={S.field}>
                    <label style={S.label}>phone</label>
                    <input
                      style={S.input}
                      type="text"
                      placeholder="01XXXXXXXXX"
                      value={capPhone}
                      onChange={(e) => setCapPhone(e.target.value)}
                    />
                  </div>
                  <div style={S.field}>
                    <label style={S.label}>email</label>
                    <input
                      style={S.input}
                      type="text"
                      placeholder="optional"
                      value={capEmail}
                      onChange={(e) => setCapEmail(e.target.value)}
                    />
                  </div>
                  <div style={S.field}>
                    <label style={S.label}>session_year</label>
                    <input
                      style={S.input}
                      type="text"
                      placeholder="2024-25"
                      value={capSession}
                      onChange={(e) => setCapSession(e.target.value)}
                    />
                  </div>
                </div>

                {/* Buttons */}
                <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                  <button
                    style={S.btnSecondary}
                    onClick={() => {
                      setCapEditId(null);
                      setCapName(""); setCapStudentId(""); setCapPhone("");
                      setCapEmail(""); setCapSession(""); setCapDept("");
                      setCapShift("Day"); setCapSemester("1"); setCapRank(1);
                    }}
                  >
                    Clear
                  </button>
                  <button
                    style={{ ...S.btn, opacity: capSaveBusy ? 0.5 : 1 }}
                    onClick={saveCaptain}
                    disabled={capSaveBusy}
                  >
                    {capSaveBusy ? "…" : "Save Captain"}
                  </button>
                </div>
              </div>

              {/* Section 2: Filter bar */}
              <div
                style={{
                  display: "flex",
                  gap: 8,
                  marginBottom: 12,
                  flexWrap: "wrap",
                  alignItems: "flex-end",
                  flexShrink: 0,
                }}
              >
                <div>
                  <div style={{ ...S.label, marginBottom: 4 }}>Dept</div>
                  <select
                    style={{ ...S.select, width: 90, padding: "7px 8px" }}
                    value={filterDept}
                    onChange={(e) => setFilterDept(e.target.value)}
                  >
                    <option value="">All</option>
                    {["CST","ET","ENT","RAC","FT","MT"].map((d) => (
                      <option key={d}>{d}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <div style={{ ...S.label, marginBottom: 4 }}>Shift</div>
                  <select
                    style={{ ...S.select, width: 100, padding: "7px 8px" }}
                    value={filterShift}
                    onChange={(e) => setFilterShift(e.target.value)}
                  >
                    <option value="">All</option>
                    <option>Day</option>
                    <option>Morning</option>
                  </select>
                </div>
                <div>
                  <div style={{ ...S.label, marginBottom: 4 }}>Sem</div>
                  <select
                    style={{ ...S.select, width: 70, padding: "7px 8px" }}
                    value={filterSemester}
                    onChange={(e) => setFilterSemester(e.target.value)}
                  >
                    <option value="">All</option>
                    {["1","2","3","4","5","6","7"].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    fontSize: 12,
                    color: "#94a3b8",
                    cursor: "pointer",
                    paddingBottom: 8,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={showInactive}
                    onChange={(e) => setShowInactive(e.target.checked)}
                    style={{ width: "auto" }}
                  />
                  Show Inactive
                </label>
                <button
                  style={{ ...S.btn, padding: "7px 16px", opacity: captainsBusy ? 0.5 : 1 }}
                  onClick={loadCaptains}
                  disabled={captainsBusy}
                >
                  {captainsBusy ? "…" : "Load"}
                </button>
              </div>

              {/* Captain cards */}
              <div style={{ flex: 1, overflow: "auto" }}>
                {!captainsLoaded ? (
                  <div style={{ color: "#94a3b8", textAlign: "center", padding: 30, fontSize: 13 }}>
                    Click Load to fetch captains.
                  </div>
                ) : captains.length === 0 ? (
                  <div style={{ color: "#94a3b8", textAlign: "center", padding: 30, fontSize: 13 }}>
                    No captains found.
                  </div>
                ) : (
                  captains.map((c) => (
                    <div
                      key={c.captain_id}
                      style={{
                        background: "#273449",
                        border: "1px solid #334155",
                        borderRadius: 10,
                        padding: 12,
                        marginBottom: 10,
                      }}
                    >
                      {/* Top row */}
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 6 }}>
                        <div>
                          {/* Rank label before name */}
                          <span style={{
                            fontSize: 11,
                            fontWeight: 700,
                            padding: "1px 7px",
                            borderRadius: 5,
                            marginRight: 6,
                            background: c.captain_rank === 1 ? "#0c4a6e" : "#2e1065",
                            border: c.captain_rank === 1 ? "1px solid #38bdf8" : "1px solid #a78bfa",
                            color: c.captain_rank === 1 ? "#38bdf8" : "#a78bfa",
                          }}>
                            {c.captain_rank === 1 ? "1st" : "2nd"}
                          </span>
                          <span style={{ fontWeight: 700, fontSize: 14, color: "#e2e8f0" }}>
                            {c.captain_name}
                          </span>
                          {/* Badges */}
                          <span style={{ marginLeft: 8, fontSize: 11, background: "#0f172a", border: "1px solid #334155", padding: "2px 6px", borderRadius: 5, color: "#38bdf8" }}>
                            {c.department}
                          </span>
                          <span style={{ marginLeft: 4, fontSize: 11, background: "#0f172a", border: "1px solid #334155", padding: "2px 6px", borderRadius: 5, color: "#818cf8" }}>
                            {c.shift}
                          </span>
                          <span style={{ marginLeft: 4, fontSize: 11, background: "#0f172a", border: "1px solid #334155", padding: "2px 6px", borderRadius: 5, color: "#94a3b8" }}>
                            Sem {c.semester}
                          </span>
                        </div>
                        {/* Active badge */}
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            padding: "2px 8px",
                            borderRadius: 6,
                            border: c.is_active ? "1px solid #10b981" : "1px solid #ef4444",
                            color: c.is_active ? "#bbf7d0" : "#fecaca",
                            background: c.is_active ? "#064e3b" : "#450a0a",
                          }}
                        >
                          {c.is_active ? "active" : "inactive"}
                        </span>
                      </div>

                      {/* Details */}
                      <div style={{ fontSize: 12, color: "#94a3b8", marginBottom: 8, display: "flex", flexWrap: "wrap", gap: "4px 12px" }}>
                        {c.student_id && <span>🪪 {c.student_id}</span>}
                        {c.phone && <span>📞 {c.phone}</span>}
                        {c.email && <span>✉️ {c.email}</span>}
                        {c.session_year && <span>📅 {c.session_year}</span>}
                      </div>

                      {/* ID + buttons */}
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{ fontSize: 11, fontFamily: "monospace", color: "#64748b" }}>
                          #{c.captain_id}
                        </span>
                        <div style={{ display: "flex", gap: 6 }}>
                          <button
                            style={S.btnEdit}
                            onClick={() => editCaptain(c)}
                          >
                            Edit
                          </button>
                          {c.is_active && (
                            <button
                              style={S.btnDanger}
                              onClick={() => deactivateCaptain(c.captain_id, c.captain_name)}
                            >
                              Deactivate
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* ── TAB: Priority Documents ── */}
          {tab === "priority" && (
            <div style={{ ...S.body, display: "flex", flexDirection: "column", gap: 0 }}>
              {/* Section 1: Search & Add */}
              <div
                style={{
                  background: "#273449",
                  border: "1px solid #334155",
                  borderRadius: 10,
                  padding: 14,
                  marginBottom: 16,
                  flexShrink: 0,
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 600, color: "#94a3b8", marginBottom: 12 }}>
                  ➕ Add Document to Priority List
                </div>

                {/* Search for document */}
                <div style={S.field}>
                  <label style={S.label}>Search for document to add</label>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      style={{ ...S.input, flex: 1 }}
                      type="text"
                      placeholder="Search by query, chunk_id, or doc_id (e.g., doc_001_chunk_01 or 123)"
                      value={prioritySearchQuery}
                      onChange={(e) => setPrioritySearchQuery(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && searchForPriority()}
                    />
                    <button
                      style={{ ...S.btn, opacity: prioritySearchBusy ? 0.5 : 1 }}
                      onClick={searchForPriority}
                      disabled={prioritySearchBusy}
                    >
                      {prioritySearchBusy ? "…" : "Search"}
                    </button>
                  </div>
                  <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 4 }}>
                    💡 Tip: Enter chunk_id (e.g., doc_001_chunk_01) or doc_id (e.g., 123) for direct lookup
                  </div>
                </div>

                {/* Search results */}
                {prioritySearchResults.length > 0 && !selectedDocForPriority && (
                  <div style={{ marginTop: 12, maxHeight: 200, overflow: "auto" }}>
                    {prioritySearchResults.map((r) => (
                      <div
                        key={r.doc_id}
                        onClick={() => setSelectedDocForPriority(r)}
                        style={{
                          background: "#0f172a",
                          border: "1px solid #334155",
                          borderRadius: 8,
                          padding: 10,
                          marginBottom: 8,
                          cursor: "pointer",
                          fontSize: 12,
                        }}
                      >
                        <div style={{ color: "#94a3b8", marginBottom: 4 }}>
                          doc_id: {r.doc_id} · chunk_id: {r.chunk_id}
                        </div>
                        <div style={{ color: "#e2e8f0", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {r.content.substring(0, 150)}...
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Selected document form */}
                {selectedDocForPriority && (
                  <div style={{ marginTop: 12 }}>
                    <div style={{ background: "#0f172a", border: "1px solid #38bdf8", borderRadius: 8, padding: 10, marginBottom: 12 }}>
                      <div style={{ fontSize: 11, color: "#38bdf8", marginBottom: 6 }}>
                        ✓ Selected: doc_id={selectedDocForPriority.doc_id}
                      </div>
                      <div style={{ fontSize: 12, color: "#e2e8f0" }}>
                        {selectedDocForPriority.content.substring(0, 100)}...
                      </div>
                    </div>

                    <div style={S.two}>
                      <div style={S.field}>
                        <label style={S.label}>Priority Order (0 = highest)</label>
                        <input
                          style={S.input}
                          type="number"
                          min="0"
                          value={priorityOrder}
                          onChange={(e) => setPriorityOrder(parseInt(e.target.value) || 0)}
                        />
                      </div>
                      <div style={S.field}>
                        <label style={S.label}>Reason (optional)</label>
                        <input
                          style={S.input}
                          type="text"
                          placeholder="Why this is priority..."
                          value={priorityReason}
                          onChange={(e) => setPriorityReason(e.target.value)}
                        />
                      </div>
                    </div>

                    <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                      <button
                        style={S.btnSecondary}
                        onClick={() => {
                          setSelectedDocForPriority(null);
                          setPrioritySearchResults([]);
                          setPriorityReason("");
                        }}
                      >
                        Cancel
                      </button>
                      <button style={S.btn} onClick={addToPriority}>
                        Add to Priority
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Section 2: Priority Documents List */}
              <div style={{ marginBottom: 12, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: "#94a3b8" }}>
                  ⭐ Priority Documents ({priorityDocs.length})
                </div>
                <button
                  style={{ ...S.btn, padding: "7px 16px", opacity: priorityBusy ? 0.5 : 1 }}
                  onClick={loadPriorityDocs}
                  disabled={priorityBusy}
                >
                  {priorityBusy ? "…" : "Refresh"}
                </button>
              </div>

              {/* Priority list */}
              <div style={{ flex: 1, overflow: "auto" }}>
                {!priorityLoaded ? (
                  <div style={{ color: "#94a3b8", textAlign: "center", padding: 30, fontSize: 13 }}>
                    Loading priority documents...
                  </div>
                ) : priorityDocs.length === 0 ? (
                  <div style={{ color: "#94a3b8", textAlign: "center", padding: 30, fontSize: 13 }}>
                    No priority documents. Add some above!
                  </div>
                ) : (
                  priorityDocs.map((p) => (
                    <div
                      key={p.priority_id}
                      style={{
                        background: "#273449",
                        border: "1px solid #38bdf8",
                        borderRadius: 10,
                        padding: 12,
                        marginBottom: 10,
                      }}
                    >
                      {/* Top row */}
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 6 }}>
                        <div style={{ flex: 1 }}>
                          <span
                            style={{
                              fontSize: 11,
                              fontWeight: 700,
                              padding: "2px 8px",
                              borderRadius: 5,
                              marginRight: 6,
                              background: "#0c4a6e",
                              border: "1px solid #38bdf8",
                              color: "#38bdf8",
                            }}
                          >
                            Priority #{p.priority_order}
                          </span>
                          <span style={{ fontSize: 11, color: "#94a3b8", fontFamily: "monospace" }}>
                            doc_id: {p.doc_id}
                          </span>
                        </div>
                        <input
                          type="number"
                          min="0"
                          value={p.priority_order}
                          onChange={(e) => updatePriorityOrder(p.priority_id, parseInt(e.target.value) || 0)}
                          style={{
                            width: 60,
                            background: "#0f172a",
                            color: "#38bdf8",
                            border: "1px solid #334155",
                            borderRadius: 6,
                            padding: "4px 8px",
                            fontSize: 12,
                            textAlign: "center",
                          }}
                        />
                      </div>

                      {/* chunk_id */}
                      <div style={{ fontSize: 11, color: "#94a3b8", fontFamily: "monospace", marginBottom: 6 }}>
                        chunk_id: {p.chunk_id}
                      </div>

                      {/* Content preview */}
                      <div
                        style={{
                          fontSize: 12,
                          color: "#e2e8f0",
                          background: "#0f172a",
                          border: "1px solid #334155",
                          borderRadius: 6,
                          padding: 8,
                          marginBottom: 8,
                          maxHeight: 80,
                          overflow: "auto",
                          whiteSpace: "pre-wrap",
                          wordBreak: "break-word",
                        }}
                      >
                        {p.content}
                      </div>

                      {/* Badges */}
                      <div style={{ display: "flex", gap: 6, marginBottom: 8, flexWrap: "wrap" }}>
                        {p.doc_type && (
                          <span style={{ fontSize: 11, background: "#0f172a", border: "1px solid #334155", padding: "2px 7px", borderRadius: 6, color: "#94a3b8" }}>
                            type: {p.doc_type}
                          </span>
                        )}
                        {p.department && (
                          <span style={{ fontSize: 11, background: "#0f172a", border: "1px solid #334155", padding: "2px 7px", borderRadius: 6, color: "#94a3b8" }}>
                            dept: {p.department}
                          </span>
                        )}
                        {p.topic && (
                          <span style={{ fontSize: 11, background: "#0f172a", border: "1px solid #334155", padding: "2px 7px", borderRadius: 6, color: "#94a3b8" }}>
                            topic: {p.topic}
                          </span>
                        )}
                      </div>

                      {/* Reason */}
                      {p.reason && (
                        <div style={{ fontSize: 11, color: "#94a3b8", marginBottom: 8, fontStyle: "italic" }}>
                          💡 {p.reason}
                        </div>
                      )}

                      {/* Bottom row */}
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <span style={{ fontSize: 11, color: "#64748b" }}>
                          Added: {new Date(p.created_at).toLocaleDateString()}
                        </span>
                        <button
                          style={S.btnDanger}
                          onClick={() => removePriority(p.priority_id, p.chunk_id)}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Info box */}
              <div
                style={{
                  marginTop: 12,
                  padding: 12,
                  background: "#0c4a6e",
                  border: "1px solid #38bdf8",
                  borderRadius: 8,
                  fontSize: 12,
                  color: "#bae6fd",
                  flexShrink: 0,
                }}
              >
                <div style={{ fontWeight: 600, marginBottom: 4 }}>ℹ️ How Priority Documents Work:</div>
                <div style={{ lineHeight: 1.6 }}>
                  • Priority documents are <b>always retrieved</b> in every query
                  <br />
                  • Lower priority order = higher priority (0 is highest)
                  <br />
                  • If top_k=10 and 3 priority docs → 3 priority + 7 query-based = 10 total
                  <br />• Priority docs appear first in retrieval results
                </div>
              </div>
            </div>
          )}

          {/* ── TAB: Unanswered Queries ── */}
          {tab === "unanswered" && (
            <div style={{ ...S.body, display: "flex", flexDirection: "column", gap: 12, flex: 1, overflow: "auto" }}>

              {/* Filter & Load */}
              <div style={{ display: "flex", gap: 10, alignItems: "center", flexShrink: 0 }}>
                <select
                  style={{ ...S.select, width: 140 }}
                  value={uqStatusFilter}
                  onChange={(e) => {
                    const v = e.target.value as "" | "pending" | "success";
                    setUqStatusFilter(v);
                    loadUnansweredQueries(v);
                  }}
                >
                  <option value="">All</option>
                  <option value="pending">Pending</option>
                  <option value="success">Success</option>
                </select>
                <button
                  style={{ ...S.btnSecondary, opacity: uqBusy ? 0.5 : 1 }}
                  onClick={() => loadUnansweredQueries()}
                  disabled={uqBusy}
                >
                  {uqBusy ? "…" : "Load"}
                </button>
                {uqLoaded && (
                  <span style={{ marginLeft: "auto", fontSize: 12, color: "#94a3b8" }}>
                    {uqList.length} queries
                  </span>
                )}
              </div>

              <p style={{ fontSize: 12, color: "#94a3b8", margin: 0 }}>
                Queries that returned “no answer found”. Click a row to answer it.
              </p>

              {/* Query list */}
              <div style={{ flex: 1, overflow: "auto" }}>
                {!uqLoaded ? (
                  <div style={{ color: "#94a3b8", textAlign: "center", padding: 30, fontSize: 13 }}>
                    Click Load to fetch unanswered queries.
                  </div>
                ) : uqList.length === 0 ? (
                  <div style={{ color: "#94a3b8", textAlign: "center", padding: 30, fontSize: 13 }}>
                    No queries found.
                  </div>
                ) : (
                  uqList.map((q) => (
                    <div
                      key={q.query_id}
                      onClick={() => {
                        setUqSelectedId(q.query_id);
                        setUqSelectedQuery(q.user_query);
                        setUqAnswerResult("");
                      }}
                      style={{
                        background: "#273449",
                        border: `1px solid ${uqSelectedId === q.query_id ? "#818cf8" : "#334155"}`,
                        borderRadius: 10,
                        padding: 12,
                        marginBottom: 8,
                        cursor: "pointer",
                        boxShadow: uqSelectedId === q.query_id ? "0 0 0 2px rgba(129,140,248,.25)" : "none",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "#94a3b8", marginBottom: 6 }}>
                        <span style={{ fontFamily: "monospace" }}>
                          #{q.query_id}
                          {" · "}
                          <span style={{ color: q.status === "success" ? "#22c55e" : "#f59e0b", fontWeight: 600 }}>
                            {q.status}
                          </span>
                        </span>
                        <span>{q.query_source || ""} · {(q.created_at || "").slice(0, 16)}</span>
                      </div>
                      <div style={{ fontSize: 13, whiteSpace: "pre-wrap", wordBreak: "break-word", maxHeight: 80, overflow: "auto", fontFamily: "monospace" }}>
                        {q.user_query}
                      </div>
                      {q.rewritten_query && q.rewritten_query !== q.user_query && (
                        <div style={{ fontSize: 11, color: "#94a3b8", fontFamily: "monospace", marginTop: 4 }}>
                          Rewritten: {q.rewritten_query}
                        </div>
                      )}
                      {q.answered_chunk_id && (
                        <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                          <span style={{ fontSize: 11, background: "#0f172a", border: "1px solid #22c55e", padding: "2px 7px", borderRadius: 6, color: "#22c55e" }}>
                            answered: {q.answered_chunk_id}
                          </span>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              {/* Answer form — shown when a query is selected — identical to Add New */}
              {uqSelectedId !== null && (
                <div style={{ borderTop: "1px solid #334155", paddingTop: 14, flexShrink: 0 }}>
                  <div style={{ fontSize: 13, color: "#38bdf8", fontWeight: 600, marginBottom: 10 }}>
                    Answer Query #{uqSelectedId}:
                    <span style={{ color: "#e2e8f0", fontWeight: 400, marginLeft: 6 }}>
                      {uqSelectedQuery.slice(0, 80)}{uqSelectedQuery.length > 80 ? "…" : ""}
                    </span>
                  </div>

                  {/* chunk_id is always auto-generated by backend as answer-{uuid} */}
                  <div style={{ fontSize: 11, color: "#22c55e", marginBottom: 10 }}>
                    chunk_id — auto-generated
                  </div>

                  <div style={S.field}>
                    <label style={S.label}>
                      Content{" "}
                      <span style={{ color: "#94a3b8", fontWeight: 400 }}>
                        (min 11 chars – Bengali auto-translated → English)
                      </span>
                    </label>
                    <textarea
                      style={S.textarea}
                      placeholder="New document content…"
                      value={uqContent}
                      onChange={(e) => setUqContent(e.target.value)}
                    />
                  </div>

                  <div style={S.field}>
                    <label style={S.label}>
                      Image Upload{" "}
                      <span style={{ color: "#94a3b8", fontWeight: 400 }}>
                        (optional – Gemini will extract text from image)
                      </span>
                    </label>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleUqImageChange}
                      style={{ ...S.input, padding: "8px 11px", cursor: "pointer" }}
                    />
                    {uqImagePreview && (
                      <div style={{ marginTop: 10, position: "relative", display: "inline-block" }}>
                        <img
                          src={uqImagePreview}
                          alt="Preview"
                          style={{ maxWidth: "100%", maxHeight: 160, borderRadius: 8, border: "1px solid #334155" }}
                        />
                        <button
                          onClick={removeUqImage}
                          style={{ position: "absolute", top: 8, right: 8, background: "#450a0a",
                            color: "#fca5a5", border: "1px solid #7f1d1d", borderRadius: 6,
                            padding: "4px 8px", fontSize: 12, fontWeight: 600, cursor: "pointer" }}
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>

                  <div style={S.two}>
                    <div style={S.field}>
                      <label style={S.label}>
                        doc_type (Table Name)
                        {uqDocType === "priority_documents" && (
                          <span style={{ color: "#38bdf8", fontWeight: 400, marginLeft: 6 }}>
                            Will auto-add to priority list
                          </span>
                        )}
                      </label>
                      <select
                        style={{ ...S.select, borderColor: uqDocType === "priority_documents" ? "#38bdf8" : "#334155" }}
                        value={uqDocType}
                        onChange={(e) => setUqDocType(e.target.value)}
                      >
                        {[
                          "documents", "priority_documents", "notices", "buildings",
                          "departments", "designations", "exam_routines", "facilities",
                          "future_plans", "institutions", "lab_assignments", "labs",
                          "people", "rooms", "routine_classes", "routines", "subjects",
                        ].map((dt) => (
                          <option key={dt} value={dt}>
                            {dt === "priority_documents" ? "priority_documents (auto-priority)" : dt}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div style={S.field}>
                      <label style={S.label}>department</label>
                      <select
                        style={S.select}
                        value={uqDepartment}
                        onChange={(e) => setUqDepartment(e.target.value)}
                      >
                        <option value="">(none)</option>
                        {["CST","ET","ENT","RAC","FT","MT","Non-Tech","General"].map((d) => (
                          <option key={d}>{d}</option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div style={S.field}>
                    <label style={S.label}>topic</label>
                    <input
                      style={S.input}
                      type="text"
                      placeholder="topic"
                      value={uqTopic}
                      onChange={(e) => setUqTopic(e.target.value)}
                    />
                  </div>

                  <div style={S.field}>
                    <label style={S.label}>
                      Number of Questions for Embedding{" "}
                      <span style={{ color: "#999", fontSize: "0.9em" }}>
                        (min 5, max 30 — LLM generates these for semantic search)
                      </span>
                    </label>
                    <input
                      style={{ ...S.input, width: "120px" }}
                      type="number" min="5" max="30" placeholder="10"
                      value={uqNumQuestions}
                      onChange={(e) => setUqNumQuestions(Math.max(5, Math.min(30, parseInt(e.target.value) || 10)))}
                    />
                  </div>

                  <div style={S.field}>
                    <label style={S.label}>meta (JSON, optional)</label>
                    <input
                      style={S.input}
                      type="text"
                      placeholder='{"key":"value"}'
                      value={uqMeta}
                      onChange={(e) => setUqMeta(e.target.value)}
                    />
                  </div>

                  {uqAnswerResult && (
                    <div dangerouslySetInnerHTML={{ __html: uqAnswerResult }} style={{ marginBottom: 10 }} />
                  )}

                  <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginBottom: 12 }}>
                    <button
                      style={S.btnSecondary}
                      onClick={() => {
                        setUqSelectedId(null); setUqSelectedQuery(""); setUqAnswerResult("");
                        setUqContent(""); setUqDocType("documents");
                        setUqTopic(""); setUqDepartment(""); setUqMeta(""); setUqNumQuestions(10);
                        setUqImage(null); setUqImagePreview("");
                      }}
                    >
                      Cancel
                    </button>
                    <button
                      style={{ ...S.btn, opacity: uqSubmitBusy ? 0.5 : 1 }}
                      onClick={submitUnansweredAnswer}
                      disabled={uqSubmitBusy}
                    >
                      {uqSubmitBusy ? "…" : "Add Doc & Mark Success"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      <Toaster toasts={toasts} />
    </div>
  );
}
