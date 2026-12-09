import React, { useState, useEffect } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { ChevronLeft, ChevronRight, CheckCircle2, RotateCcw, MessageSquare, Download, Hash, ShieldCheck, FileText, MousePointer2, AlertCircle, Eye, History, HelpCircle, X } from 'lucide-react';
import { StageProgressBar, StatusBadge, cn } from '../components/CommonUI';
import { docService } from '../services/docService';
import SignaturePad from '../components/SignaturePad';
import ReviewDocumentPage from '../components/ReviewDocumentPage';
import {
    SIGNER_COLORS,
    SIGNATURE_BOX_WIDTH_PX,
    SIGNATURE_BOX_HEIGHT_PX,
} from '../utils/signerColors';
import { hasRole } from '../utils/userRoles';
import { getGoogleDocsPreviewUrl } from '../utils/googleDocs';
import ThemeToggle from '../components/ThemeToggle';

const DocumentReviewView = ({ currentUser, theme, onToggleTheme }) => {
    const { id } = useParams();
    const navigate = useNavigate();
    const location = useLocation();
    const [doc, setDoc] = useState(null);
    const googleDocUrl = doc?.google_doc_url || doc?.createPayload?.google_doc_url || '';
    const [loading, setLoading] = useState(true);
    const [comments, setComments] = useState('');
    const [returnReason, setReturnReason] = useState('');
    const [isVerifying, setIsVerifying] = useState(false);
    const [isSigning, setIsSigning] = useState(false);
    const [currentSignature, setCurrentSignature] = useState(null);
    const [signers, setSigners] = useState([]);
    const [activeSigner, setActiveSigner] = useState(null);
    const [dragOverPage, setDragOverPage] = useState(null);
    const [leftPanelCollapsed, setLeftPanelCollapsed] = useState(false);
    const [rightPanelCollapsed, setRightPanelCollapsed] = useState(false);
    const [showTrail, setShowTrail] = useState(false);
    const [showOriginalPreview, setShowOriginalPreview] = useState(false);
    const [previewUrl, setPreviewUrl] = useState(null);
    const [hideSignatureManifest, setHideSignatureManifest] = useState(false);
    const [source, setSource] = useState({ status: 'idle', file: null, error: null });
    const [isLocalDraft, setIsLocalDraft] = useState(false);
    const [isPublishing, setIsPublishing] = useState(false);
    const [isSavingDraft, setIsSavingDraft] = useState(false);
    const notificationRequested = location.state?.notificationRequested;
    const publishSuccess = location.state?.publishSuccess;

    const currentUserId = localStorage.getItem('sim_user_id');
    const isAdmin = hasRole(currentUser, 'Admin');
    const isAuthor = doc &&
        String(currentUserId) === String(doc.author_id) &&
        (hasRole(currentUser, 'Author') || isAdmin);
    const isSetupMode = doc?.current_stage_id === 1 && isAuthor;
    
    // Determine current user's role in this document (if any)
    const currentUserSigner = doc && signers.find(s => parseInt(s.user_id) === parseInt(currentUserId));
    const currentUserSignerRole = currentUserSigner?.role_name || currentUserSigner?.role;
    const isCurrentUserReviewer = hasRole(currentUser, 'Reviewer') &&
        hasRole({ role: currentUserSignerRole }, 'Reviewer');
    const isCurrentUserApprover = hasRole(currentUser, 'Approver') &&
        hasRole({ role: currentUserSignerRole }, 'Approver');
    
    // Check if current user has already signed at this stage
    const hasCurrentUserSigned = currentUserSigner?.status === 'SIGNED';
    
    // Count total approvers at current stage (for multi-approver logic)
    const approversAtCurrentStage = doc ? signers.filter(s => s.role === 'APPROVER' || s.role_name === 'Approver') : [];
    const signedApproversCount = approversAtCurrentStage.filter(s => s.status === 'SIGNED').length;
    const allApproversHaveSigned = signedApproversCount === approversAtCurrentStage.length;
    
    // Check if user is a stakeholder (signer) in this document
    const isUserAStakeholder = (!!currentUserSigner &&
        (isCurrentUserReviewer || isCurrentUserApprover)) || isAdmin;
    
    const isDraftAuthorAction = isLocalDraft && isAuthor && doc?.current_stage_id === 1;

    // Determine if user can take action in current stage
    const canActOnCurrentStage = isSetupMode ||
        isDraftAuthorAction ||
        (doc?.current_stage_id === 2 && (isCurrentUserReviewer || isAdmin)) ||
        (doc?.current_stage_id === 3 && (isCurrentUserApprover || isAdmin));
    
    // Check if user's role is appropriate for current stage
    const isRoleAppropriateForStage = isDraftAuthorAction ||
        (isAuthor && doc?.current_stage_id === 1) ||
        (isCurrentUserReviewer && doc?.current_stage_id === 2) ||
        (isCurrentUserApprover && doc?.current_stage_id === 3);
    
    // Show action panel only if user's role is appropriate for current stage
    const showActionPanel = canActOnCurrentStage && isRoleAppropriateForStage;
    
    const canReviewOrSign = !isAuthor || doc?.current_stage_id === 1;
    const showSignatureManifest = !hideSignatureManifest && (isSetupMode || doc?.current_stage_id > 1);

    useEffect(() => {
        return () => {
            if (previewUrl?.startsWith('blob:')) {
                window.URL.revokeObjectURL(previewUrl);
            }
        };
    }, [previewUrl]);

    const fetchDoc = async () => {
        setLoading(true);
        try {
            const data = await docService.getDocumentById(id);
            setDoc(data);
            setSigners(data.signers || []);
            setIsLocalDraft(Boolean(data.is_local_draft));
        } catch (err) {
            console.error("Failed to fetch document:", err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchDoc();
    }, [id]);

    // Fetch the original .docx so page 1 can be rendered client-side, exactly like
    // the placement canvas used during intake. Server preview remains the fallback.
    useEffect(() => {
        if (!doc) return undefined;

        if (doc.is_local_draft && googleDocUrl) {
            setSource({ status: 'nonDocx', file: null, error: null });
            return undefined;
        }

        let cancelled = false;
        setSource({ status: 'loading', file: null, error: null });

        docService.getDocumentSource(doc.doc_id, doc.author_id)
            .then((file) => {
                if (cancelled) return;
                if (!file) throw new Error('Source file unavailable');
                // PDF and DOCX are rendered locally. Other formats use the
                // archived-preview fallback.
                const fileName = (file.name || '').toLowerCase();
                const isPdf = (file.type || '').includes('pdf') || fileName.endsWith('.pdf');
                const isDocx = fileName.endsWith('.docx') ||
                    (file.type || '').includes('wordprocessingml');
                if (!isPdf && !isDocx) {
                    setSource({ status: 'nonDocx', file: null, error: null });
                    return;
                }
                setSource({ status: 'ready', file, error: null });
            })
            .catch((error) => {
                if (!cancelled) setSource({ status: 'unavailable', file: null, error });
            });

        return () => {
            cancelled = true;
        };
    }, [doc?.doc_id, googleDocUrl]);

    useEffect(() => {
        const fetchConfig = async () => {
            try {
                const response = await fetch('/api/config');
                const config = await response.json();
                setHideSignatureManifest(config.hideSignatureManifest);
            } catch (err) {
                console.error("Failed to fetch config:", err);
            }
        };
        fetchConfig();
    }, []);

    const handleTransition = async (action) => {
        if (action === 'APPROVE') {
            if (isAuthor && doc?.current_stage_id === 1 && !currentUserSigner) {
                confirmTransition(action, false, null);
                return;
            }
            setIsSigning(true);
            return;
        }
        if (action === 'UNAPPROVE') {
            confirmTransition(action, false);
            return;
        }
        confirmTransition(action, false);
    };

    const onSignatureComplete = async (sigData) => {
        setCurrentSignature(sigData);
        setIsSigning(false);

        if (doc.current_stage_id === 3) {
            setIsVerifying(true);
            // Simulate Biometric Scanning / Compliance sealing
            setTimeout(() => {
                confirmTransition('APPROVE', true, sigData);
            }, 1800);
        } else {
            confirmTransition('APPROVE', false, sigData);
        }
    };

    const confirmTransition = async (action, biometricVerified, sigData) => {
        if (isLocalDraft && action === 'APPROVE') {
            setIsPublishing(true);
            try {
                const result = await docService.publishLocalDraft(id, signers);
                navigate(`/documents/${result.doc_id}`, {
                    state: {
                        publishSuccess: {
                            title: doc.title,
                            signers: signers.map((signer) => ({
                                name: signer.full_name,
                                email: signer.email,
                            })),
                        },
                        notificationRequested: result.notificationRequested,
                    },
                });
            } catch (error) {
                console.error('Failed to publish local draft:', error);
                alert(`Could not publish the draft: ${error.message}`);
            } finally {
                setIsPublishing(false);
            }
            return;
        }

        const data = {
            action,
            performer_id: localStorage.getItem('sim_user_id') || (doc.current_stage_id === 1 ? doc.author_id : 1),
            notes: comments,
            metadata: {
                rejection_reason_code: returnReason,
                biometric_verified: biometricVerified,
                signature_image: sigData || currentSignature
            }
        };

        try {
            await docService.transitionDocument(id, data);
            setIsVerifying(false);
            navigate('/documents');
        } catch (err) {
            alert("Transition failed: " + err.message);
            setIsVerifying(false);
        }
    };

    const handleSavePositions = async () => {
        try {
            await docService.saveSignerPositions(id, signers);
            alert("Signer positions saved and manifest updated!");
        } catch (err) {
            console.error("Failed to save positions:", err);
            alert("Could not save signer positions: " + err.message);
        }
    };

    const handleSaveDraft = async () => {
        setIsSavingDraft(true);
        try {
            await docService.saveSignerPositions(id, signers);
            navigate('/documents');
        } catch (err) {
            console.error('Failed to save draft:', err);
            alert(`Could not save the draft: ${err.message}`);
        } finally {
            setIsSavingDraft(false);
        }
    };

    const handleDragStart = (signer) => {
        setActiveSigner(signer);
        setDragOverPage(null);
    };

    const handleDragEnd = () => {
        setActiveSigner(null);
        setDragOverPage(null);
    };

    const handleDropOnDocument = (e, pageNumber) => {
        e.preventDefault();
        e.stopPropagation();
        setDragOverPage(null);
        if (!activeSigner) return;

        const rect = e.currentTarget.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const boxWidth = Math.min(SIGNATURE_BOX_WIDTH_PX, rect.width * 0.34);
        const boxHeight = SIGNATURE_BOX_HEIGHT_PX;
        const minX = ((boxWidth / 2 + 8) / rect.width) * 100;
        const maxX = 100 - minX;
        const minY = ((boxHeight / 2 + 16) / rect.height) * 100;
        const maxY = 100 - minY;
        const x = Math.min(maxX, Math.max(minX, ((e.clientX - rect.left) / rect.width) * 100));
        const y = Math.min(maxY, Math.max(minY, ((e.clientY - rect.top) / rect.height) * 100));

        setSigners(prev => prev.map(s => 
            s.user_id === activeSigner.user_id 
            ? { ...s, x_pos: x, y_pos: y, page_number: pageNumber }
            : s
        ));
        setActiveSigner(null);
    };

    const handlePreviewOriginal = async () => {
        if (showOriginalPreview) {
            setShowOriginalPreview(false);
            return;
        }

        setShowOriginalPreview(true);
        if (previewUrl) return;

        if (googleDocUrl) {
            setPreviewUrl(getGoogleDocsPreviewUrl(googleDocUrl));
            return;
        }

        try {
            const url = await docService.getDocumentPreview(doc.doc_id);
            setPreviewUrl(url);
        } catch (err) {
            setShowOriginalPreview(false);
            alert('Unable to preview document: ' + err.message);
        }
    };

    const handleDownloadCopy = async () => {
        try {
            await docService.downloadDocument(doc.doc_id, doc);
        } catch (error) {
            console.error('Failed to prepare document download:', error);
            alert(`Unable to download document: ${error.message}`);
        }
    };

    if (loading) return (
        <div className="flex-1 flex items-center justify-center bg-slate-50 min-h-[400px]">
            <div className="flex flex-col items-center gap-3">
                <div className="animate-spin rounded-full h-10 w-10 border-4 border-slate-200 border-t-primary"></div>
                <span className="text-xs font-bold text-slate-400 uppercase tracking-widest">Loading Document...</span>
            </div>
        </div>
    );

    if (!doc) return <div className="p-8 text-center text-ruby font-bold">Document not found.</div>;

    const hasStoredDocument = !!doc.storage_provider && doc.storage_provider !== 'NONE';
    const showSourceDocument = hasStoredDocument || source.status !== 'idle';

    // Signature layers are mounted inside each real page rectangle so saved
    // x/y percentages correspond to the source document, not the panel.
    const renderPageOverlay = (pageNumber) => (
        <div
            className={cn("absolute inset-0 z-20", (!isSetupMode || !activeSigner) && "pointer-events-none")}
            onDragOver={(e) => {
                if (!isSetupMode) return;
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'move';
                if (dragOverPage !== pageNumber) setDragOverPage(pageNumber);
            }}
            onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) {
                    setDragOverPage((prev) => (prev === pageNumber ? null : prev));
                }
            }}
            onDrop={(e) => handleDropOnDocument(e, pageNumber)}
        >
            {isSetupMode && activeSigner && dragOverPage === pageNumber && (
                <div className="absolute inset-0 flex items-center justify-center bg-primary/5 text-primary text-[10px] uppercase font-bold tracking-widest pointer-events-none">
                    <span className="rounded-md bg-white/90 px-3 py-1.5 shadow-sm border border-primary/20">
                        Drop {activeSigner.role_name || activeSigner.role} signature card on Page {pageNumber}
                    </span>
                </div>
            )}
            {signers.map((s, index) => {
                if (!(s.x_pos > 0) || Number(s.page_number) !== pageNumber) return null;

                const isMySigner = parseInt(s.user_id) === parseInt(currentUserId);
                const isMyTurn = canActOnCurrentStage && isRoleAppropriateForStage && isMySigner && !s.signature_data && !currentSignature;
                const signature = s.signature_data || (isMySigner ? currentSignature : null);
                const color = SIGNER_COLORS[index % SIGNER_COLORS.length];

                return (
                    <div
                        key={`${s.user_id}_page_${pageNumber}`}
                        style={{
                            left: `${s.x_pos}%`,
                            top: `${s.y_pos}%`,
                            width: `min(${SIGNATURE_BOX_WIDTH_PX}px, 34%)`,
                            height: `${SIGNATURE_BOX_HEIGHT_PX}px`,
                            transform: 'translate(-50%, -50%)',
                            borderColor: color,
                            backgroundColor: `${color}12`,
                            boxShadow: isMyTurn ? `0 0 0 3px ${color}24` : undefined
                        }}
                        title={`${s.full_name} · ${s.role_name || s.role} · Page ${pageNumber}`}
                        className={cn(
                            "absolute flex flex-col items-center justify-center rounded border-2 border-dashed",
                            isMyTurn
                                ? "pointer-events-auto shadow-md cursor-pointer animate-pulse hover:scale-105 transition-all"
                                : "pointer-events-none"
                        )}
                        onClick={() => {
                            if (isMyTurn) {
                                setActiveSigner(s);
                                setIsSigning(true);
                            }
                        }}
                    >
                        <span
                            className="absolute -top-2 left-1.5 rounded px-1.5 py-[1px] text-[7px] font-black uppercase tracking-widest text-white shadow-sm"
                            style={{ backgroundColor: color }}
                        >
                            {s.role_name || s.role}
                        </span>

                        {signature ? (
                            <img
                                src={signature}
                                className="max-h-[76%] max-w-[86%] object-contain mix-blend-multiply transition-all duration-500 animate-in zoom-in"
                                alt={`${s.full_name} Seal`}
                            />
                        ) : isMyTurn ? (
                            <span className="text-[9px] font-black tracking-wider uppercase" style={{ color }}>Click to Sign</span>
                        ) : (
                            <span className="max-w-[88%] truncate text-[9px] font-bold tracking-wide" style={{ color }}>{s.full_name}</span>
                        )}
                    </div>
                );
            })}
        </div>
    );

    return (
        <div className="flex-1 flex flex-col h-screen overflow-hidden bg-slate-100">
            
            {/* Design Shell Header */}
            <header className="bg-white border-b border-slate-200/80 px-6 py-3 flex items-center justify-between shadow-sm z-20 shrink-0 select-none">
                <div className="flex items-center gap-3">
                    <button onClick={() => navigate(-1)} className="p-2 hover:bg-slate-50 rounded-lg transition-colors border border-slate-150">
                        <ChevronLeft size={16} className="text-slate-600" />
                    </button>
                    <div>
                        <h1 className="text-sm font-bold text-slate-800 tracking-tight flex items-center gap-2">
                            <FileText size={16} className="text-primary" /> {doc.title}
                        </h1>
                        <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="text-[9px] font-bold bg-slate-100 text-slate-500 px-1 py-0.5 rounded font-mono uppercase">v{doc.version}.0</span>
                            <StatusBadge status={doc.status} />
                        </div>
                    </div>
                </div>

                {/* Stage Indicator in Header */}
                <div className="hidden md:flex items-center justify-center flex-1 max-w-sm mx-10">
                    <StageProgressBar currentStage={doc.current_stage_id} />
                </div>

                {/* Header Action Buttons */}
                <div className="flex items-center gap-2">
                    {(!isLocalDraft || doc.file) && (
                        <button 
                            onClick={handleDownloadCopy}
                            className="px-3 py-2 border border-slate-200 rounded-lg text-xs font-bold text-slate-600 hover:bg-slate-50 transition-colors flex items-center gap-1.5 shadow-sm"
                            title="Download Source Document"
                        >
                            <Download size={14} /> Download Copy
                        </button>
                    )}
                    {!isLocalDraft && (
                        <button
                            onClick={handlePreviewOriginal}
                            className={cn(
                                "px-3 py-2 border rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm",
                                showOriginalPreview 
                                    ? "bg-primary/5 border-primary text-primary" 
                                    : "border-slate-200 text-slate-600 hover:bg-slate-50"
                            )}
                        >
                            <Eye size={14} /> {showOriginalPreview ? 'Hide Original' : 'Preview Original'}
                        </button>
                    )}
                    <button 
                        onClick={() => setShowTrail(!showTrail)}
                        className={cn(
                            "px-3 py-2 border rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 shadow-sm",
                            showTrail 
                                ? "bg-primary text-white border-primary" 
                                : "border-slate-200 text-slate-600 hover:bg-slate-50"
                        )}
                    >
                        <History size={14} /> View Audit Trail
                    </button>
                    <ThemeToggle theme={theme} onToggle={onToggleTheme} />
                </div>
            </header>

            {publishSuccess && (
                <section
                    role="status"
                    className="mx-6 mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-5 py-4 text-emerald-950"
                >
                    <div className="flex items-start gap-3">
                        <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald">
                            <CheckCircle2 size={22} />
                        </div>
                        <div className="min-w-0">
                            <h2 className="text-base font-bold">Success! Your document has been submitted</h2>
                            <p className="mt-1 text-sm font-semibold">{publishSuccess.title}</p>
                            {publishSuccess.signers.length > 0 && (
                                <p className="mt-2 text-xs text-emerald-900">
                                    Workflow participants: {publishSuccess.signers
                                        .map((signer) => signer.name || signer.email)
                                        .filter(Boolean)
                                        .join(', ')}
                                </p>
                            )}
                        </div>
                    </div>
                </section>
            )}

            {typeof notificationRequested === 'boolean' && (
                <div className={cn(
                    "px-6 py-2 text-xs font-medium border-b",
                    notificationRequested
                        ? "bg-blue-50 border-blue-100 text-blue-800"
                        : "bg-amber-50 border-amber-200 text-amber-800"
                )}>
                    {notificationRequested
                        ? 'Email notification request submitted to the backend. Delivery is not confirmed here.'
                        : 'Workflow published, but no signer email addresses were available for notification.'}
                </div>
            )}

            <div className="flex-1 flex overflow-hidden relative">
                
                {/* Left Panel: Stakeholder Library (Setup Mode Only) */}
                {isSetupMode && (
                    <div 
                        className={cn(
                            "bg-white border-r border-slate-200 flex flex-col shadow-sm z-30 transition-all duration-300 relative",
                            leftPanelCollapsed ? "w-12 px-1 py-4" : "w-72 p-5"
                        )}
                    >
                        <button 
                            onClick={() => setLeftPanelCollapsed(!leftPanelCollapsed)}
                            className="absolute -right-3 top-5 w-6 h-6 bg-white border border-slate-200 rounded-full flex items-center justify-center shadow-md z-40 hover:bg-slate-50 transition-colors"
                        >
                            <ChevronLeft size={12} className={cn("transition-transform duration-300 text-slate-500", leftPanelCollapsed && "rotate-180")} />
                        </button>

                        {!leftPanelCollapsed ? (
                            <div className="flex flex-col h-full min-h-0 animate-in fade-in duration-300">
                                <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-4">Workflow Stakeholders</h3>
                                <div className="space-y-3 flex-1 min-h-0 overflow-y-auto overscroll-contain pr-1">
                                    {signers.map(s => (
                                        <div 
                                            key={s.user_id}
                                            draggable
                                            onDragStart={() => handleDragStart(s)}
                                            onDragEnd={handleDragEnd}
                                            className={cn(
                                                "p-3 rounded-lg border flex items-center gap-3 cursor-grab active:cursor-grabbing select-none transition-all group hover:border-primary hover:shadow-md",
                                                s.x_pos > 0 ? "bg-emerald/5 border-emerald/20 text-emerald" : "bg-white border-slate-100"
                                            )}
                                        >
                                            <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-700 font-bold text-xs group-hover:bg-primary group-hover:text-white transition-all shadow-inner shrink-0">
                                                {s.full_name.charAt(0)}
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <div className="text-xs font-bold text-slate-800 truncate leading-none">{s.full_name}</div>
                                                <div className="text-[8px] text-slate-400 font-bold uppercase tracking-wider mt-1">{s.role_name || s.role}</div>
                                            </div>
                                            {s.x_pos > 0 && (
                                                <div className="w-4 h-4 rounded-full bg-emerald text-white flex items-center justify-center animate-in zoom-in duration-200">
                                                    <CheckCircle2 size={10} />
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                                <div className="p-3 bg-primary/5 rounded-lg border border-primary/10 mt-4">
                                    <div className="flex items-start gap-2">
                                        <MousePointer2 size={14} className="text-primary mt-0.5 shrink-0" />
                                        <p className="text-[10px] text-slate-500 leading-relaxed">
                                            <strong className="text-primary block font-bold">DRAG SIGNATURE PLACEMENT</strong>
                                            Pick a stakeholder card above and drag it onto the document canvas to specify where they must sign.
                                        </p>
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <div className="flex flex-col items-center gap-4 mt-6 animate-in fade-in duration-300">
                                {signers.map(s => (
                                    <div 
                                        key={s.user_id}
                                        draggable
                                        onDragStart={() => handleDragStart(s)}
                                        onDragEnd={handleDragEnd}
                                        className={cn(
                                            "w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-bold border transition-all cursor-grab active:cursor-grabbing shadow-sm",
                                            s.x_pos > 0 ? "bg-emerald text-white border-emerald" : "bg-slate-50 border-slate-200 text-slate-600"
                                        )}
                                        title={`${s.full_name} (${s.role_name || s.role})`}
                                    >
                                        {s.full_name.charAt(0)}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {/* Center Panel: Interactive Document Canvas */}
                <div 
                    className="flex-1 overflow-y-auto p-8 relative scroll-smooth flex flex-col items-center gap-8 bg-[#F1F5F9]"
                    onDragOver={(e) => e.preventDefault()}
                >
                    {/* Visual warning if no signature points set */}
                    {isSetupMode && signers.some(s => s.x_pos === 0) && (
                        <div className="w-full max-w-4xl bg-amber-50 border border-amber-200 rounded-lg p-3 flex items-center gap-3 text-amber-800 animate-in slide-in-from-top-2 duration-300">
                            <AlertCircle size={16} className="text-amber-500 shrink-0" />
                            <span className="text-xs font-semibold">Placements Pending: Drag and drop all stakeholder signatures onto the pages to initialize the document workflow.</span>
                        </div>
                    )}

                    {/* Source document pages */}
                    {showSourceDocument ? (
                        <ReviewDocumentPage
                            file={source.file}
                            sourceStatus={source.status}
                            sourceError={source.error}
                            previewSrc={previewUrl || (googleDocUrl
                                ? getGoogleDocsPreviewUrl(googleDocUrl)
                                : `/api/documents/${doc.doc_id}/preview?userId=${currentUserId}`)}
                            renderOverlay={renderPageOverlay}
                            documentTitle={doc.title}
                            transactionReference={`#DS-${doc.doc_id}-${new Date(doc.created_at).getFullYear()}`}
                        />
                    ) : (
                        <div className="bg-white shadow-xl min-h-[960px] w-full max-w-4xl border border-slate-200/60 relative p-16 md:p-20 shrink-0 flex flex-col select-none rounded-lg">
                            <div className="absolute -left-12 top-0 text-[9px] font-black text-slate-400 bg-white border border-slate-100 px-2 py-1 rounded shadow-sm">PAGE 1</div>

                            {/* Interactive Watermark */}
                            {doc.current_stage_id < 4 && (
                                <div className="absolute inset-0 flex items-center justify-center opacity-[0.015] pointer-events-none select-none overflow-hidden">
                                    <span className="text-7xl font-black rotate-45 uppercase tracking-[0.2em]">CONFIDENTIAL DRAFT</span>
                                </div>
                            )}

                            {renderPageOverlay(1)}

                            <div className="flex-1 flex flex-col font-serif">
                                {/* Document header markup */}
                                <div className="flex justify-between items-start mb-8 border-b-4 border-slate-800 pb-5">
                                    <div className="text-2xl font-black tracking-tight text-slate-800">DOC<span className="text-primary">SIGNER</span> LOGISTICS</div>
                                    <div className="text-right">
                                        <div className="text-[9px] font-bold text-slate-400 uppercase tracking-widest">TRANSACTION REFERENCE</div>
                                        <div className="text-xs font-mono font-bold text-primary">#DS-{doc.doc_id}-{new Date(doc.created_at).getFullYear()}</div>
                                    </div>
                                </div>

                                <h2 className="text-xl font-extrabold text-slate-800 border-b border-slate-200 pb-2 mb-6 uppercase tracking-tight">{doc.title}</h2>

                                {googleDocUrl ? (
                                    <div className="w-full flex-1 rounded-lg overflow-hidden border border-slate-200 shadow-inner flex flex-col min-h-[600px]">
                                        <iframe
                                            src={getGoogleDocsPreviewUrl(googleDocUrl)}
                                            className="w-full flex-1 border-0"
                                            title="Google Workspace Document Preview"
                                            allow="autoplay"
                                        />
                                    </div>
                                ) : (
                                    <div className="space-y-6 text-sm text-slate-700 leading-relaxed text-justify pr-2 flex-1">
                                        <p><strong>1. PROVISIONS OF INTENT:</strong> This transactional record represents the compliance ledger initialized and authorized by the initiating creator <span className="text-primary font-bold">{doc.author_name}</span>. This contract dictates subsequent signers must perform execution within SOC 2 SLA limits.</p>
                                        <p><strong>2. CRYPTOGRAPHIC SAFEGUARDS:</strong> The final record generated on completion of the state workflow will be watermarked and hashed using SHA-512 cryptographic checks, locking version changes.</p>
                                        <p><strong>3. CONSENT OF CONTRACT:</strong> By continuing through the sign-off manifest gates, all stakeholders acknowledge legal consent under ESIGN frameworks.</p>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Workflow signature manifest — a ledger, not a source page */}
                    {showSignatureManifest && (
                        <div className="bg-white shadow-xl min-h-[960px] w-full max-w-4xl border border-slate-200/60 relative p-16 md:p-20 shrink-0 flex flex-col select-none rounded-lg">
                            <div className="flex-1 flex flex-col font-serif">
                                <div className="border-b border-slate-800 pb-4 mb-8">
                                    <p className="text-[8px] font-black text-primary tracking-[0.18em] uppercase mb-1">Workflow ledger · not a source page</p>
                                    <h2 className="text-xl font-extrabold text-slate-800 uppercase tracking-tight">Compliance Signature Manifest</h2>
                                    <p className="text-[9px] text-slate-400 font-bold mt-1 tracking-wider uppercase">LEDGER IDENTIFIER: {doc.doc_id}-{doc.version}</p>
                                </div>

                                {/* Manifest Table */}
                                <div className="overflow-hidden border border-slate-150 rounded-lg mb-8 shadow-sm">
                                    <table className="w-full text-left border-collapse">
                                        <thead className="bg-slate-50 border-b border-slate-200">
                                            <tr className="text-slate-400 font-bold text-[9px] uppercase tracking-wider">
                                                <th className="p-3">Governance Role</th>
                                                <th className="p-3">Stakeholder</th>
                                                <th className="p-3">Status</th>
                                                <th className="p-3 text-center">Interactive Signature Gate</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100 bg-white">
                                            {signers.map(s => {
                                                const isCurrentSignerUser = parseInt(s.user_id) === parseInt(currentUserId);
                                                const canThisRoleSign = isCurrentSignerUser && s.status !== 'SIGNED' && isRoleAppropriateForStage;

                                                return (
                                                    <tr key={s.user_id} className="hover:bg-slate-50/50 transition-colors h-20">
                                                        <td className="p-3 font-mono text-[10px] text-slate-500 uppercase">{s.role_name || s.role}</td>
                                                        <td className="p-3">
                                                            {isSetupMode ? (
                                                                <div
                                                                    draggable
                                                                    onDragStart={() => handleDragStart(s)}
                                                                    onDragEnd={handleDragEnd}
                                                                    className={cn(
                                                                        "inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border cursor-grab active:cursor-grabbing select-none transition-all text-xs",
                                                                        s.x_pos > 0
                                                                            ? "bg-emerald/5 border-emerald-200 text-emerald font-bold"
                                                                            : "bg-slate-50 border-slate-200 text-slate-700 hover:border-primary hover:bg-white"
                                                                    )}
                                                                >
                                                                    <div className="w-5 h-5 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold text-[9px]">{s.full_name.charAt(0)}</div>
                                                                    <span>{s.full_name}</span>
                                                                    <MousePointer2 size={10} className="text-slate-400 shrink-0" />
                                                                </div>
                                                            ) : (
                                                                <div className="flex items-center gap-2">
                                                                    <div className="w-6 h-6 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center font-bold text-[9px] shadow-inner">{s.full_name.charAt(0)}</div>
                                                                    <span className="font-bold text-slate-800 text-xs">{s.full_name}</span>
                                                                </div>
                                                            )}
                                                        </td>
                                                        <td className="p-3">
                                                            <span className={cn(
                                                                "px-2 py-0.5 rounded-full text-[8px] font-black uppercase tracking-widest border",
                                                                s.status === 'SIGNED' ? "bg-emerald/10 text-emerald border-emerald-250" : "bg-amber-50 text-amber-700 border-amber-100"
                                                            )}>
                                                                {s.status}
                                                            </span>
                                                        </td>
                                                        {/* Placement status / signature gate */}
                                                        <td className="p-3 text-center border-l border-slate-50">
                                                            {isSetupMode ? (
                                                                <div className={cn(
                                                                    "w-44 h-12 rounded-lg flex flex-col items-center justify-center gap-1 transition-all mx-auto border-2 text-xs",
                                                                    s.x_pos > 0
                                                                        ? "bg-emerald/5 border-emerald-300 text-emerald"
                                                                        : "bg-white border-dashed border-slate-300 text-slate-400"
                                                                )}>
                                                                    {s.x_pos > 0 ? (
                                                                        <div className="flex items-center gap-1">
                                                                            <CheckCircle2 size={14} />
                                                                            <span className="text-[9px] font-bold uppercase">Placed on page {s.page_number || 1}</span>
                                                                        </div>
                                                                    ) : (
                                                                        <div className="flex flex-col items-center">
                                                                            <MousePointer2 size={12} />
                                                                            <span className="text-[8px] font-bold uppercase mt-0.5">Place on a document page</span>
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            ) : (
                                                                <div 
                                                                    className={cn(
                                                                        "w-44 h-12 rounded-lg flex flex-col items-center justify-center gap-1 transition-all mx-auto border text-xs select-none",
                                                                        s.status === 'SIGNED'
                                                                            ? "bg-emerald/5 border-emerald-200 text-emerald"
                                                                            : (canThisRoleSign
                                                                                ? "bg-primary/5 border-primary text-primary hover:bg-primary hover:text-white cursor-pointer shadow-sm hover:shadow active:scale-95"
                                                                                : "bg-slate-50 border-slate-200 text-slate-400")
                                                                    )}
                                                                    onClick={() => {
                                                                        if (canThisRoleSign) {
                                                                            setActiveSigner(s);
                                                                            setIsSigning(true);
                                                                        }
                                                                    }}
                                                                >
                                                                    {s.status === 'SIGNED' ? (
                                                                        <div className="flex items-center gap-1"><CheckCircle2 size={14} /><span className="text-[9px] font-bold uppercase">Authentic Seal</span></div>
                                                                    ) : canThisRoleSign ? (
                                                                        <div className="flex items-center gap-1"><ShieldCheck size={14} /><span className="text-[9px] font-bold uppercase">Click to Sign</span></div>
                                                                    ) : (
                                                                        <span className="text-[8px] font-bold uppercase tracking-wider">Awaiting Signature</span>
                                                                    )}
                                                                </div>
                                                            )}
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>

                                <p className="text-[10px] text-slate-500 italic mb-10 leading-relaxed border-l-2 border-primary/20 pl-3 py-1 bg-slate-50 rounded-r">
                                    Manifest Seal: This workflow transitions and signature seals comply with ESIGN standards. Sealing represents irrevocable consent of the source document.
                                </p>
                            </div>
                        </div>
                    )}
                </div>

                {/* Right Panel: Interactive Actions & Logs */}
                <div 
                    className={cn(
                        "bg-white border-l border-slate-200 flex flex-col shadow-[-4px_0_15px_rgba(0,0,0,0.02)] z-30 transition-all duration-300 relative select-none",
                        rightPanelCollapsed ? "w-12 px-1 py-4" : "w-96 p-6"
                    )}
                >
                    <button 
                        onClick={() => setRightPanelCollapsed(!rightPanelCollapsed)}
                        className="absolute -left-3 top-5 w-6 h-6 bg-white border border-slate-200 rounded-full flex items-center justify-center shadow-md z-40 hover:bg-slate-50 transition-colors"
                    >
                        <ChevronRight size={12} className={cn("transition-transform duration-300 text-slate-500", rightPanelCollapsed && "rotate-180")} />
                    </button>

                    {!rightPanelCollapsed ? (
                        <div className="flex-1 flex flex-col h-full animate-in fade-in duration-300">
                            {isLocalDraft && (
                                <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-[10px] font-medium leading-relaxed text-amber-800">
                                    Browser-only draft: saved on this device. Reviewers cannot see it until you publish.
                                </div>
                            )}
                            
                            {/* If Show Audit Trail is active, render Audit logs timeline */}
                            {showTrail ? (
                                <div className="flex-1 flex flex-col h-full overflow-hidden">
                                    <div className="flex items-center justify-between mb-4 pb-2 border-b border-slate-100">
                                        <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                                            <History size={14} className="text-primary" /> Document Audit Trail
                                        </h3>
                                        <button onClick={() => setShowTrail(false)} className="text-[10px] text-primary font-bold hover:underline">
                                            Close Log
                                        </button>
                                    </div>
                                    <div className="flex-1 overflow-y-auto pr-1 space-y-5 custom-scrollbar">
                                        {doc.audit_log && doc.audit_log.length > 0 ? (
                                            doc.audit_log.map((log, i) => (
                                                <div key={i} className="flex gap-3 relative group">
                                                    {i < doc.audit_log.length - 1 && (
                                                        <div className="absolute left-[7px] top-[14px] bottom-[-22px] w-[2px] bg-slate-100" />
                                                    )}
                                                    <div className={cn(
                                                        "w-4.5 h-4.5 rounded-full flex items-center justify-center text-white shrink-0 z-10 shadow-sm mt-0.5",
                                                        log.action_taken === 'APPROVED' ? 'bg-emerald text-[8px]' :
                                                        log.action_taken === 'RETURN' ? 'bg-[#FF9800] text-[8px]' : 'bg-primary text-[8px]'
                                                    )}>
                                                        {log.action_taken === 'APPROVED' ? '✓' : '➔'}
                                                    </div>
                                                    <div>
                                                        <p className="text-xs font-bold text-slate-800 leading-none">{log.performer_name || 'System Process'}</p>
                                                        <p className="text-[8px] text-slate-400 uppercase mt-1 tracking-wider">{new Date(log.created_at).toLocaleString()}</p>
                                                        <span className={cn(
                                                            "inline-block px-1.5 py-0.5 text-[8px] font-black uppercase tracking-wider rounded border mt-1.5",
                                                            log.action_taken === 'APPROVED' ? 'bg-emerald/5 border-emerald/20 text-emerald' :
                                                            log.action_taken === 'RETURN' ? 'bg-amber-50 border-amber-100 text-amber-700' :
                                                            'bg-blue-50 border-blue-100 text-primary'
                                                        )}>
                                                            {log.action_taken}
                                                        </span>
                                                        {log.comments && (
                                                            <p className="text-[10px] text-slate-500 leading-relaxed bg-slate-50 p-2 rounded-lg border border-slate-100/80 mt-2 font-medium">
                                                                {log.comments}
                                                            </p>
                                                        )}
                                                    </div>
                                                </div>
                                            ))
                                        ) : (
                                            <div className="p-8 text-center text-slate-400 text-xs italic">
                                                No compliance events logged yet.
                                            </div>
                                        )}
                                    </div>
                                </div>
                            ) : (
                                <div className="flex-1 flex flex-col h-full">
                                    {/* Action forms rendering based on permissions */}
                                    {canReviewOrSign ? (
                                        showActionPanel ? (
                                            <div className="flex-1 flex flex-col justify-between h-full">
                                                {isLocalDraft && (
                                                    <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[10px] font-semibold text-amber-800">
                                                        Draft is ready to publish to reviewers. Publish will create the workflow and notify assigned reviewers and approvers.
                                                    </div>
                                                )}
                                                <div className="space-y-5">
                                                    <div>
                                                        <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">
                                                            {doc.current_stage_id === 2 ? '📋 Reviewer Comments' : '✅ Approval Feedback'}
                                                        </label>
                                                        <textarea
                                                            value={comments}
                                                            onChange={(e) => setComments(e.target.value)}
                                                            placeholder={doc.current_stage_id === 2 ? "Provide review notes, findings, or SLA requests..." : "Provide final approval notes..."}
                                                            className="w-full h-36 p-3 text-xs border border-slate-200 rounded-lg focus:ring-4 focus:ring-primary/5 focus:border-primary focus:outline-none resize-none transition-all bg-slate-50/20"
                                                        />
                                                    </div>
                                                    {doc.current_stage_id === 2 && (
                                                        <div className="animate-in slide-in-from-top-2">
                                                            <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">Reconciliation Reason Code</label>
                                                            <select
                                                                value={returnReason}
                                                                onChange={(e) => setReturnReason(e.target.value)}
                                                                className="w-full p-2.5 text-xs border border-slate-200 rounded-lg focus:outline-none bg-white font-semibold text-slate-700 shadow-sm"
                                                            >
                                                                <option value="">Select reason code...</option>
                                                                <option value="CONTENT_INACCURATE">Content Inaccurate</option>
                                                                <option value="MISSING_INFORMATION">Missing Information</option>
                                                                <option value="DEPARTMENT_POLICY">Department Policy</option>
                                                                <option value="LEGAL_CONFLICT">Legal Conflict</option>
                                                                <option value="BUDGET_EXCEEDED">Budget Threshold Exceeded</option>
                                                            </select>
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Action buttons footer */}
                                                <div className="border-t border-slate-100 pt-4 mt-auto space-y-3">
                                                    {doc.current_stage_id === 1 && !isLocalDraft && (
                                                        <button
                                                            onClick={handleSavePositions}
                                                            className="w-full h-11 bg-white border border-slate-200 text-slate-700 text-[10px] font-black uppercase tracking-widest rounded-lg hover:border-primary hover:text-primary transition-all flex items-center justify-center gap-1.5 shadow-sm"
                                                        >
                                                            <RotateCcw size={12} /> Save Placements
                                                        </button>
                                                    )}

                                                    {isLocalDraft ? (
                                                        <div className="flex gap-2">
                                                            <button
                                                                onClick={handleSaveDraft}
                                                                disabled={isSavingDraft || isPublishing}
                                                                className="flex-1 h-12 bg-white border border-slate-200 text-slate-700 text-[10px] font-black uppercase tracking-widest rounded-lg hover:border-primary hover:text-primary transition-all flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50"
                                                            >
                                                                {isSavingDraft ? (
                                                                    <><Hash className="animate-spin" size={13} /> Saving...</>
                                                                ) : (
                                                                    <><FileText size={13} /> Save Draft</>
                                                                )}
                                                            </button>
                                                            <button
                                                                onClick={() => handleTransition('APPROVE')}
                                                                disabled={isVerifying || isSigning || isPublishing || isSavingDraft || (doc.current_stage_id === 1 && signers.some(s => s.x_pos === 0))}
                                                                className={cn(
                                                                    "flex-[1.4] h-12 text-white font-bold flex items-center justify-center gap-2 text-xs rounded-lg transition-all shadow-md active:scale-95",
                                                                    isVerifying ? "bg-emerald animate-pulse" : "bg-primary hover:bg-primary/95",
                                                                    (doc.current_stage_id === 1 && signers.some(s => s.x_pos === 0)) && "bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed shadow-none"
                                                                )}
                                                            >
                                                                {isPublishing ? (
                                                                    <><Hash className="animate-spin" size={14} /> Publishing...</>
                                                                ) : (
                                                                    <><CheckCircle2 size={16} /> Publish to Reviewers</>
                                                                )}
                                                            </button>
                                                        </div>
                                                    ) : !isLocalDraft && hasCurrentUserSigned ? (
                                                        <button
                                                            onClick={() => handleTransition('UNAPPROVE')}
                                                            className="w-full h-11 bg-slate-100 border border-slate-200 hover:bg-slate-200 text-slate-700 text-[10px] font-black uppercase tracking-widest rounded-lg transition-all flex items-center justify-center gap-1.5 active:scale-95"
                                                        >
                                                            <RotateCcw size={12} /> Revoke Seal Signature
                                                        </button>
                                                    ) : (
                                                        <button
                                                            onClick={() => handleTransition('APPROVE')}
                                                            disabled={isVerifying || isSigning || isPublishing || (doc.current_stage_id === 1 && signers.some(s => s.x_pos === 0))}
                                                            className={cn(
                                                                "w-full h-12 text-white font-bold flex items-center justify-center gap-2 text-xs rounded-lg transition-all shadow-md active:scale-95",
                                                                isVerifying ? "bg-emerald animate-pulse" : "bg-primary hover:bg-primary/95",
                                                                (doc.current_stage_id === 1 && signers.some(s => s.x_pos === 0)) && "bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed shadow-none"
                                                            )}
                                                        >
                                                            {isPublishing ? (
                                                                <><Hash className="animate-spin" size={14} /> Publishing...</>
                                                            ) : isVerifying ? (
                                                                <><Hash className="animate-spin" size={14} /> Sealing Document...</>
                                                            ) : (
                                                                <>
                                                                    <CheckCircle2 size={16} /> 
                                                                    {doc.current_stage_id === 1 ? 'Publish to Reviewers' : (
                                                                        doc.current_stage_id === 3 && allApproversHaveSigned && currentUserSigner ? 'Final Approve & Close' : 'Approve & Sign'
                                                                    )}
                                                                </>
                                                            )}
                                                        </button>
                                                    )}
                                                    {doc.current_stage_id > 1 && !hasCurrentUserSigned && (
                                                        <button
                                                            onClick={() => handleTransition('RETURN')}
                                                            disabled={isVerifying || isSigning}
                                                            className="w-full h-11 bg-amber-50 border border-amber-250 text-amber-700 text-[10px] font-black uppercase tracking-widest rounded-lg hover:bg-amber-100 transition-all flex items-center justify-center gap-1.5 active:scale-95"
                                                        >
                                                            <RotateCcw size={12} /> Return to Author
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        ) : isUserAStakeholder ? (
                                            <div className="flex-1 flex flex-col justify-center text-center py-10 animate-in fade-in duration-300">
                                                <div className="w-12 h-12 rounded-full bg-primary/10 text-primary flex items-center justify-center mx-auto mb-3 shadow-inner">
                                                    <FileText size={20} />
                                                </div>
                                                <h3 className="font-bold text-slate-800 text-sm mb-1">
                                                    {doc?.current_stage_id === 1 && isCurrentUserReviewer ? 'Review Not Started' :
                                                     isCurrentUserReviewer && doc?.current_stage_id > 2 ? 'Review Complete' :
                                                     isCurrentUserApprover && doc?.current_stage_id < 3 ? 'Awaiting Approval Stage' :
                                                     'Compliance Workflow Active'}
                                                </h3>
                                                <p className="text-[10px] text-slate-500 leading-relaxed px-4">
                                                    {doc?.current_stage_id === 1 && isCurrentUserReviewer ?
                                                        `This document is still in Draft. The author must publish it before review actions are available.${doc.status === 'PENDING_REVIEW' ? ' Its status says Pending Review, but the workflow stage is still Draft.' : ''}` :
                                                    isCurrentUserReviewer && doc?.current_stage_id === 2 ?
                                                        "Review phase is active. Provide your feedback above." :
                                                    isCurrentUserReviewer && doc?.current_stage_id > 2 ?
                                                        "Your review is complete. Document is now awaiting approval." :
                                                    isCurrentUserApprover && doc?.current_stage_id === 2 ?
                                                        "Document is currently in review phase. You will be notified when approval is needed." :
                                                    isCurrentUserApprover && doc?.current_stage_id === 3 ?
                                                        "Approval phase is active. Provide your feedback above." :
                                                    "Workflow transitions are active. Respective role holders will sign next."}
                                                </p>
                                            </div>
                                        ) : (
                                            <div className="flex-1 flex flex-col justify-center text-center py-10 animate-in fade-in duration-300">
                                                <div className="w-12 h-12 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center mx-auto mb-3">
                                                    <HelpCircle size={20} />
                                                </div>
                                                <h3 className="font-bold text-slate-800 text-sm mb-1">Workflow Entitlements</h3>
                                                <p className="text-[10px] text-slate-500 leading-relaxed px-4">
                                                    You can preview this document, but your role does not possess permissions to sign or return it.
                                                </p>
                                            </div>
                                        )
                                    ) : (
                                        <div className="flex-1 flex flex-col justify-start text-center py-10 animate-in fade-in duration-300">
                                            <div className="w-12 h-12 rounded-full bg-emerald/10 text-emerald flex items-center justify-center mx-auto mb-3 shadow-inner">
                                                <CheckCircle2 size={20} />
                                            </div>
                                            <h3 className="font-bold text-slate-800 text-sm mb-1">Document Submitted</h3>
                                            <p className="text-[10px] text-slate-500 leading-relaxed px-4">
                                                Your document is in the workflow stream. View the timeline changes by clicking "View Audit Trail" above.
                                            </p>
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="flex flex-col items-center gap-6 mt-12 animate-in fade-in duration-300">
                            <button 
                                onClick={() => { setRightPanelCollapsed(false); setShowTrail(true); }}
                                className="w-8 h-8 rounded-full bg-slate-50 border border-slate-200 text-slate-600 flex items-center justify-center cursor-pointer hover:bg-primary hover:text-white transition-all shadow-sm"
                                title="Open Event Logs"
                            >
                                <History size={14} />
                            </button>
                            <button 
                                onClick={() => { setRightPanelCollapsed(false); setShowTrail(false); }}
                                className="w-8 h-8 rounded-full bg-slate-50 border border-slate-200 text-slate-600 flex items-center justify-center cursor-pointer hover:bg-primary hover:text-white transition-all shadow-sm"
                                title="Open Action Panel"
                            >
                                <MessageSquare size={14} />
                            </button>
                        </div>
                    )}
                </div>
            </div>

            {/* Original source preview */}
            {showOriginalPreview && (
                <div
                    className="fixed inset-0 z-[90] bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4"
                    onClick={() => setShowOriginalPreview(false)}
                >
                    <div
                        className="w-[min(1100px,94vw)] h-[92vh] bg-white rounded-xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95 duration-200"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-100 shrink-0">
                            <div className="flex items-center gap-2 min-w-0">
                                <div className="w-7 h-7 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
                                    <Eye size={14} />
                                </div>
                                <div className="min-w-0">
                                    <p className="text-xs font-bold text-slate-800 leading-none">Original Source Preview</p>
                                    <p className="text-[9px] text-slate-400 font-medium truncate mt-1">{doc.title}</p>
                                </div>
                            </div>
                            <button
                                onClick={() => setShowOriginalPreview(false)}
                                className="p-2 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
                                aria-label="Close original preview"
                            >
                                <X size={16} />
                            </button>
                        </div>
                        <div className="flex-1 relative bg-slate-100">
                            {previewUrl ? (
                                <iframe
                                    src={previewUrl}
                                    className="absolute inset-0 w-full h-full border-0 bg-white"
                                    title="Original source document preview"
                                />
                            ) : (
                                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
                                    <div className="animate-spin rounded-full h-9 w-9 border-4 border-slate-200 border-t-primary" />
                                    <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Loading source preview...</span>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* Electronic signature Biometric sealing container */}
            {isSigning && (
                <div className="fixed inset-0 z-[100] bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
                    <SignaturePad
                        userId={localStorage.getItem('sim_user_id') || (doc.current_stage_id === 1 ? doc.author_id : 1)}
                        onSave={onSignatureComplete}
                        onCancel={() => setIsSigning(false)}
                    />
                </div>
            )}

            {/* Integrity Overlay */}
            {isVerifying && (
                <div className="fixed inset-0 z-[100] bg-slate-950/80 backdrop-blur-md flex flex-col items-center justify-center p-4">
                    <div className="flex flex-col items-center gap-4 text-center max-w-sm">
                        <div className="w-16 h-16 bg-[#009688]/10 text-[#009688] rounded-full flex items-center justify-center animate-pulse border border-[#009688]/20">
                            <Hash size={32} />
                        </div>
                        <h3 className="text-white font-extrabold text-lg tracking-tight">SOC 2 Compliance Sealing</h3>
                        <p className="text-slate-400 text-xs leading-relaxed font-medium">Encrypting final document nodes, verifying signer credentials, and writing cryptographical ledger signatures...</p>
                    </div>
                </div>
            )}
        </div>
    );
};

export default DocumentReviewView;
