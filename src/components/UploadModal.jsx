import React, { useState, useEffect } from 'react';
import {
    X, Upload, CheckCircle, ArrowRight, ArrowLeft, FileText,
    MousePointer2, Plus, FileSignature, UserPlus, Users, Info
} from 'lucide-react';
import { docService } from '../services/docService';
import { draftService } from '../services/draftService';
import { useNavigate } from 'react-router-dom';
import { cn } from './CommonUI';
import SignPlacementCanvas from './SignPlacementCanvas';
import { SIGNER_COLORS } from '../utils/signerColors';
import { getGoogleDocsPreviewUrl } from '../utils/googleDocs';
import {
    DOCUMENT_FILE_ACCEPT,
    MAX_DOCUMENT_SIZE_BYTES,
    isSupportedDocumentFile,
} from '../utils/documentFormats';

const STEPS = [
    { id: 1, label: 'Select Document', hint: 'Title and source file' },
    { id: 2, label: 'Reviewers & Approvers', hint: 'Assign workflow roles' },
    { id: 3, label: 'Sign Placement', hint: 'Where each person signs' },
    { id: 4, label: 'Preview & Save', hint: 'Confirm and save to your workflow' },
];

// Default drop positions (percent of page) arranged in a loose 2-column grid,
// so boxes for up to eight stakeholders never stack on top of each other.
const PLACEMENT_SLOTS = [
    [30, 38],
    [70, 38],
    [30, 54],
    [70, 54],
    [30, 70],
    [70, 70],
    [30, 86],
    [70, 86],
];

// "Who needs to sign?" modes, modeled after the DocuSign intake screen.
// The choice shapes what step 2 (Reviewers & Approvers) shows and how the
// final signer lists are built on submit.
const SIGN_MODES = [
    { id: 'ME_OTHERS', label: 'Me + Others', hint: 'You and others sign', icon: UserPlus },
    { id: 'JUST_OTHERS', label: 'Just Others', hint: 'Only others sign', icon: Users },
];

const emptyForm = () => ({
    step: 1,
    title: '',
    description: '',
    file: null,
    reviewers: [],
    approvers: [],
    sourceType: 'FILE',
    googleUrl: '',
    signMode: 'JUST_OTHERS',
});

const getTitleFromFileName = (fileName) => fileName.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ');

const isValidEmail = (email) => {
    const value = email.trim();
    const [localPart, ...domainParts] = value.split('@');
    if (!localPart || domainParts.length !== 1 || localPart.length > 64) return false;
    if (localPart.startsWith('.') || localPart.endsWith('.') || localPart.includes('..')) return false;
    if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(localPart)) return false;

    const domainLabels = domainParts[0].split('.');
    return domainLabels.length > 1 &&
        domainLabels.every((label) =>
            label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label)
        ) &&
        /^[a-z]{2,63}$/i.test(domainLabels[domainLabels.length - 1]);
};

const getUserWorkflowRoles = (user) => {
    const roleValues = [
        ...(Array.isArray(user.roles) ? user.roles : String(user.roles || '').split(',')),
        ...(Array.isArray(user.role_names) ? user.role_names : String(user.role_names || '').split(',')),
        ...(Array.isArray(user.role_assignments) ? user.role_assignments : []),
        ...(Array.isArray(user.role) ? user.role : String(user.role || '').split(',')),
        user.role_name,
    ].filter(Boolean);

    return [...new Set(roleValues.map((role) => {
        const roleName = role && typeof role === 'object'
            ? role.name || role.role_name || role.role || role.label
            : role;
        const normalizedRole = String(roleName || '').toLowerCase();
        if (normalizedRole.includes('review')) return 'Reviewer';
        if (normalizedRole.includes('approv')) return 'Approver';
        return null;
    }).filter(Boolean))];
};

const UploadModal = ({ isOpen, onClose, onRefresh, initialFile = null }) => {
    const navigate = useNavigate();
    const [step, setStep] = useState(1);
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [file, setFile] = useState(null);
    const [reviewers, setReviewers] = useState([]);
    const [approvers, setApprovers] = useState([]);
    const [sourceType, setSourceType] = useState('FILE');
    const [googleUrl, setGoogleUrl] = useState('');
    const [signMode, setSignMode] = useState('JUST_OTHERS');
    const [signerName, setSignerName] = useState('');
    const [signerEmail, setSignerEmail] = useState('');
    const [signerRole, setSignerRole] = useState('Reviewer');
    const [activeSignerInput, setActiveSignerInput] = useState(null);
    const [addError, setAddError] = useState('');
    const [ccName, setCcName] = useState('');
    const [ccEmail, setCcEmail] = useState('');
    const [ccError, setCcError] = useState('');
    const [ccList, setCcList] = useState([]);
    const [emailSubject, setEmailSubject] = useState('');
    const [emailMessage, setEmailMessage] = useState('');
    const [loading, setLoading] = useState(false);
    const [users, setUsers] = useState([]);
    const [stepError, setStepError] = useState('');
    const [placements, setPlacements] = useState({});
    const [focusedPlacement, setFocusedPlacement] = useState('');
    const [activePlacementPage, setActivePlacementPage] = useState(1);

    const resetForm = () => {
        const next = emptyForm();
        setStep(next.step);
        setTitle(next.title);
        setDescription(next.description);
        setFile(next.file);
        setReviewers(next.reviewers);
        setApprovers(next.approvers);
        setSourceType(next.sourceType);
        setGoogleUrl(next.googleUrl);
        setSignMode(next.signMode);
        setSignerName('');
        setSignerEmail('');
        setSignerRole('Reviewer');
        setActiveSignerInput(null);
        setAddError('');
        setCcName('');
        setCcEmail('');
        setCcError('');
        setCcList([]);
        setEmailSubject('');
        setEmailMessage('');
        setLoading(false);
        setStepError('');
        setPlacements({});
        setFocusedPlacement('');
        setActivePlacementPage(1);
    };

    useEffect(() => {
        const fetchUsers = async () => {
            if (!isOpen) return;
            try {
                const data = await docService.getSigners();
                setUsers(Array.isArray(data) ? data : []);
            } catch (e) {
                console.error(e);
                setUsers([]);
            }
        };
        fetchUsers();
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen) resetForm();
    }, [isOpen]);

    // A file dropped on the home page arrives pre-attached; open the wizard on it.
    useEffect(() => {
        if (!isOpen || !initialFile) return;
        setSourceType('FILE');
        setFile(initialFile);
        setTitle((prev) => prev || getTitleFromFileName(initialFile.name));
    }, [isOpen, initialFile]);

    // The author signs independently of their Reviewer/Approver account roles.
    const currentUser = (() => {
        try { return JSON.parse(localStorage.getItem('ds_current_user') || '{}'); } catch { return {}; }
    })();
    const authorId = (localStorage.getItem('sim_user_id') || '1').toString();
    const meName = currentUser.full_name ||
        users.find((u) => u.user_id.toString() === authorId)?.full_name || 'You';
    const department = currentUser.dept || '';
    const authorRecord = users.find((u) => u.user_id?.toString() === authorId);
    let effectiveReviewers = reviewers;
    let effectiveApprovers = approvers;
    const resolveSigners = (ids, assignment) => ids.map((id) => {
        const found = users.find((u) => u.user_id.toString() === id);
        return found
            ? { ...found, assignment }
            : { user_id: id, full_name: id === authorId ? `${meName} (You)` : `User ${id}`, assignment };
    });
    const selectedReviewerUsers = resolveSigners(effectiveReviewers, 'Reviewer');
    const selectedApproverUsers = resolveSigners(effectiveApprovers, 'Approver');
    const authorSigner = signMode === 'ME_OTHERS'
        ? {
            ...(authorRecord || currentUser),
            user_id: authorId,
            full_name: `${meName} (You)`,
            assignment: 'Signer',
        }
        : null;
    const selectedSigners = [
        ...(authorSigner ? [authorSigner] : []),
        ...selectedReviewerUsers,
        ...selectedApproverUsers,
    ];
    const notificationRecipients = [...new Map(
        selectedSigners
            .map((signer) => signer.email?.trim())
            .filter(Boolean)
            .map((email) => [email.toLowerCase(), email])
    ).values()];
    const notificationSubject = emailSubject.trim() || `Signature requested: ${title}`;
    const signerCards = selectedSigners.map((signer, idx) => ({
        ...signer,
        key: `${signer.assignment.toLowerCase()}-${signer.user_id}`,
        color: SIGNER_COLORS[idx % SIGNER_COLORS.length],
    }));
    const placementBoxes = signerCards
        .filter((signer) => placements[signer.key])
        .map((signer) => ({
            key: signer.key,
            name: signer.full_name,
            role: signer.assignment,
            color: signer.color,
            xPct: placements[signer.key].xPct,
            yPct: placements[signer.key].yPct,
            pageNumber: placements[signer.key].pageNumber || 1,
        }));
    const placedCount = placementBoxes.length;
    const placedPageCount = new Set(placementBoxes.map((box) => box.pageNumber)).size;
    const sourceLabel = sourceType === 'FILE'
        ? (file?.name || 'Local document')
        : (googleUrl || 'Google Doc link');

    useEffect(() => {
        setActivePlacementPage(1);
    }, [file, sourceType]);

    const focusSigner = (signer) => {
        if (placements[signer.key]) {
            setActivePlacementPage(placements[signer.key].pageNumber || 1);
            setFocusedPlacement(signer.key);
            return;
        }
        const pageNumber = activePlacementPage;
        setPlacements((prev) => {
            const boxesOnPage = Object.values(prev).filter((p) => (p.pageNumber || 1) === pageNumber).length;
            const slot = PLACEMENT_SLOTS[boxesOnPage % PLACEMENT_SLOTS.length];
            return {
                ...prev,
                [signer.key]: { xPct: slot[0], yPct: slot[1], pageNumber },
            };
        });
        setFocusedPlacement(signer.key);
    };

    const movePlacement = (key, xPct, yPct) => {
        setPlacements((prev) => ({
            ...prev,
            [key]: { ...prev[key], xPct, yPct },
        }));
    };

    const removePlacement = (key) => {
        setPlacements((prev) => {
            const next = { ...prev };
            delete next[key];
            return next;
        });
        setFocusedPlacement((prev) => (prev === key ? '' : prev));
    };

    const clearPlacements = () => {
        setPlacements({});
        setFocusedPlacement('');
    };

    // Resolve a typed email to a registered user. The backend only accepts
    // known user ids in the reviewers/approvers arrays, so free-form entries
    // must match an existing account.
    const findUserByEmail = (email) => users.find(
        (u) => (u.email || '').toLowerCase() === email.trim().toLowerCase()
    );

    const normalizeSearchText = (value) => String(value || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9@.\-_ ]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const getSignerName = (user) => user.full_name || user.name ||
        [user.first_name, user.last_name].filter(Boolean).join(' ') || '';

    const getSignerSuggestions = (query, field = 'name') => {
        const normalizedQuery = normalizeSearchText(query);
        if (!normalizedQuery) return [];

        return users
            .filter((user) => {
                const id = String(user.user_id);
                const alreadyAssigned = reviewers.includes(id)
                    || approvers.includes(id)
                    || (signMode === 'ME_OTHERS' && id === authorId);
                const assignedRoles = getUserWorkflowRoles(user);
                const canFillSelectedRole = assignedRoles.length === 0 || assignedRoles.includes(signerRole);
                if (alreadyAssigned || !canFillSelectedRole) return false;

                if (field === 'email') {
                    return normalizeSearchText(user.email).includes(normalizedQuery);
                }

                const searchableName = normalizeSearchText(getSignerName(user));
                const nameWords = searchableName.split(' ');
                return searchableName.includes(normalizedQuery) ||
                    nameWords.some((word) => word.startsWith(normalizedQuery));
            })
            .sort((left, right) => {
                const leftMatch = normalizeSearchText(field === 'email'
                    ? left.email
                    : getSignerName(left));
                const rightMatch = normalizeSearchText(field === 'email'
                    ? right.email
                    : getSignerName(right));
                const leftExact = leftMatch.startsWith(normalizedQuery) ? 0 : 1;
                const rightExact = rightMatch.startsWith(normalizedQuery) ? 0 : 1;
                if (leftExact !== rightExact) return leftExact - rightExact;
                return leftMatch.localeCompare(rightMatch);
            })
            .slice(0, 5);
    };

    const selectSignerSuggestion = (user) => {
        setSignerName(getSignerName(user));
        setSignerEmail(user.email || '');
        setActiveSignerInput(null);
        setAddError('');
    };

    // Resolve the account for its name, while leaving workflow role selection explicit.
    const handleSignerEmailChange = (value) => {
        setSignerEmail(value);
        setActiveSignerInput('email');
        setAddError('');
        const match = findUserByEmail(value);
        if (match) setSignerName(getSignerName(match));
    };

    const handleAddSigner = () => {
        const name = signerName.trim();
        const email = signerEmail.trim();
        if (!name) {
            setAddError('Enter the signer\'s name.');
            return;
        }
        if (!isValidEmail(email)) {
            setAddError('Enter a valid email address.');
            return;
        }
        const match = findUserByEmail(email);
        if (!match) {
            setAddError(`"${email}" is not a registered user — they need an account before they can sign.`);
            return;
        }
        const assignedRoles = getUserWorkflowRoles(match);
        if (assignedRoles.length > 0 && !assignedRoles.includes(signerRole)) {
            setAddError(`${match.full_name} is not assigned the ${signerRole} role.`);
            return;
        }
        const idStr = match.user_id.toString();
        if (signerRole === 'Reviewer') {
            if (reviewers.includes(idStr)) {
                setAddError(`${match.full_name} is already added as a reviewer.`);
                return;
            }
            if (approvers.includes(idStr) || (signMode === 'ME_OTHERS' && idStr === authorId)) {
                setAddError(`${match.full_name} is already assigned as an approver. Each signer can have only one role.`);
                return;
            }
            setReviewers((prev) => [...prev, idStr]);
        } else {
            if (approvers.includes(idStr)) {
                setAddError(`${match.full_name} is already added as an approver.`);
                return;
            }
            if (reviewers.includes(idStr)) {
                setAddError(`${match.full_name} is already assigned as a reviewer. Each signer can have only one role.`);
                return;
            }
            if (signMode === 'ME_OTHERS' && idStr === authorId) {
                setAddError(`${match.full_name} is already included as an approver.`);
                return;
            }
            setApprovers((prev) => [...prev, idStr]);
        }
        setSignerName('');
        setSignerEmail('');
        setActiveSignerInput(null);
        setAddError('');
    };

    const handleRemoveSigner = (signer) => {
        const idStr = signer.user_id.toString();
        if (signer.assignment === 'Reviewer') {
            setReviewers((prev) => prev.filter((id) => id !== idStr));
        } else {
            setApprovers((prev) => prev.filter((id) => id !== idStr));
        }
    };

    // CC recipients only receive the notification email — they never sign, so
    // unlike signers any email address is allowed (no registered-user check).
    const handleAddCc = () => {
        const name = ccName.trim();
        const email = ccEmail.trim().toLowerCase();
        if (!isValidEmail(email)) {
            setCcError('Enter a valid email address.');
            return;
        }
        if (ccList.some((c) => c.email === email)) {
            setCcError(`${email} is already added as a CC.`);
            return;
        }
        setCcList((prev) => [...prev, { name, email }]);
        setCcName('');
        setCcEmail('');
        setCcError('');
    };

    const handleRemoveCc = (email) => {
        setCcList((prev) => prev.filter((c) => c.email !== email));
    };

    const validateStep = (currentStep) => {
        if (currentStep === 1) {
            if (!title.trim()) return 'Enter a document title.';
            if (sourceType === 'FILE' && !file) return 'Select a supported document file.';
            if (sourceType === 'FILE' && file && !isSupportedDocumentFile(file)) {
                return 'Unsupported file format. Choose PDF, DOC, DOCX, or TXT.';
            }
            if (sourceType === 'FILE' && file && file.size > MAX_DOCUMENT_SIZE_BYTES) {
                return 'The document exceeds the 25MB size limit.';
            }
            if (sourceType === 'URL' && !googleUrl.trim()) return 'Enter a Google Doc URL.';
        }
        if (currentStep === 2) {
            if (effectiveReviewers.length === 0) return 'Select at least one reviewer.';
            if (effectiveApprovers.length === 0) return 'Select at least one approver.';
            if (effectiveReviewers.some((id) => effectiveApprovers.includes(id))) {
                return 'Each signer can have only one role. Assign reviewers and approvers to different users.';
            }
        }
        if (currentStep === 3) {
            const missing = signerCards.filter((signer) => !placements[signer.key]);
            if (missing.length === 1) return `Place a signature box for ${missing[0].full_name}.`;
            if (missing.length > 1) return `Place signature boxes for ${missing.length} more signers.`;
        }
        return '';
    };

    const goBack = () => {
        setStepError('');
        setStep((prev) => Math.max(prev - 1, 1));
    };

    const goToStep = async (target) => {
        if (loading) return;
        if (target > step) {
            for (let i = step; i < target; i += 1) {
                const error = validateStep(i);
                if (error) {
                    setStepError(error);
                    return;
                }
            }

            if (step === 1 && sourceType === 'URL') {
                setLoading(true);
                setStepError('');
                try {
                    const pdfFile = await docService.getGoogleDocPreviewFile(googleUrl.trim(), title);
                    setFile(pdfFile);
                    setSourceType('FILE');
                } catch (error) {
                    console.error('Failed to fetch Google Docs PDF preview:', error);
                    setStepError(error.message || 'Could not fetch the Google Doc as a PDF.');
                    return;
                } finally {
                    setLoading(false);
                }
            }
        }
        setStepError('');
        setStep(target);
    };

    const goNext = () => goToStep(Math.min(step + 1, STEPS.length));

    const handleSubmit = async () => {
        if (ccList.some((recipient) => !isValidEmail(recipient.email))) {
            setCcError('Remove invalid CC email addresses before saving.');
            return;
        }
        const error = validateStep(1) || validateStep(2) || validateStep(3);
        if (error) {
            setStepError(error);
            return;
        }

        setLoading(true);
        try {
            const authorId = localStorage.getItem('sim_user_id') || '1';
            const createPayload = {
                title,
                description: description.trim(),
                department: currentUser.dept || '',
                author_id: authorId,
                author_sign_required: signMode === 'ME_OTHERS',
                reviewers: effectiveReviewers,
                approvers: effectiveApprovers,
                file: sourceType === 'FILE' ? file : null,
                google_doc_url: sourceType === 'URL' ? googleUrl : null,
            };
            const notification = {
                to: notificationRecipients,
                cc: ccList.map((recipient) => recipient.email),
                subject: notificationSubject,
                message: emailMessage.trim() || `Please review and approve the document: ${title.trim()}`,
            };
            const draftId = `LOCAL-DRAFT-${crypto.randomUUID()}`;
            const signers = selectedSigners.map((signer) => {
                const assignment = signer.assignment;
                const key = `${assignment.toLowerCase()}-${signer.user_id}`;
                const placement = placements[key];
                return {
                    ...signer,
                    role: assignment.toUpperCase(),
                    role_name: assignment,
                    status: 'PENDING',
                    x_pos: placement?.xPct || 0,
                    y_pos: placement?.yPct || 0,
                    page_number: placement?.pageNumber || 1,
                };
            });
            await draftService.save({
                doc_id: draftId,
                is_local_draft: true,
                title,
                description: description.trim(),
                author_id: authorId,
                author_name: currentUser.full_name || 'You',
                department: currentUser.dept || '',
                status: 'DRAFT',
                current_stage_id: 1,
                version: 1,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
                storage_provider: file ? 'LOCAL_DRAFT' : 'NONE',
                file: sourceType === 'FILE' ? file : null,
                google_doc_url: sourceType === 'URL' ? googleUrl.trim() : null,
                signers,
                placements,
                createPayload,
                notification,
            });
            onRefresh();
            onClose();
            navigate(`/documents/${draftId}`);
        } catch (err) {
            console.error('Failed to save local draft:', err);
            alert('Could not save this browser-only draft: ' + err.message);
        } finally {
            setLoading(false);
        }
    };

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="bg-white rounded-xl shadow-2xl w-full max-w-6xl max-h-[92vh] overflow-hidden border border-slate-100 animate-in zoom-in-95 duration-200 flex flex-col">
                <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50/50 shrink-0">
                    <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2 uppercase tracking-wide">
                        <Upload size={16} className="text-primary" /> New Document Intake
                    </h3>
                    <button onClick={onClose} className="p-1.5 hover:bg-slate-200/50 rounded-full transition-colors">
                        <X size={16} className="text-slate-400" />
                    </button>
                </div>

                <>
                        <div className="px-6 pt-5 pb-4 border-b border-slate-100 shrink-0">
                            <ol className="flex items-start justify-between gap-2">
                                {STEPS.map((item, idx) => {
                                    const isActive = step === item.id;
                                    const isDone = step > item.id;
                                    return (
                                        <li key={item.id} className="flex-1 flex items-start min-w-0">
                                            <button
                                                type="button"
                                                onClick={() => goToStep(item.id)}
                                                disabled={loading}
                                                className="flex flex-col items-center text-center w-full group"
                                            >
                                                <span
                                                    className={cn(
                                                        'w-8 h-8 rounded-full flex items-center justify-center text-xs font-black border transition-all',
                                                        isDone && 'bg-emerald border-emerald text-white',
                                                        isActive && 'bg-primary border-primary text-white ring-4 ring-primary/10',
                                                        !isDone && !isActive && 'bg-white border-slate-200 text-slate-400'
                                                    )}
                                                >
                                                    {isDone ? <CheckCircle size={14} /> : item.id}
                                                </span>
                                                <span
                                                    className={cn(
                                                        'mt-2 text-[10px] font-black uppercase tracking-wider leading-tight',
                                                        isActive ? 'text-primary' : isDone ? 'text-emerald' : 'text-slate-400'
                                                    )}
                                                >
                                                    {item.label}
                                                </span>
                                                <span className="hidden sm:block mt-0.5 text-[9px] text-slate-400 font-medium">
                                                    {item.hint}
                                                </span>
                                            </button>
                                            {idx < STEPS.length - 1 && (
                                                <div
                                                    className={cn(
                                                        'hidden sm:block h-[2px] flex-1 mt-4 mx-1 rounded-full',
                                                        step > item.id ? 'bg-emerald' : 'bg-slate-200'
                                                    )}
                                                />
                                            )}
                                        </li>
                                    );
                                })}
                            </ol>
                        </div>

                        <div className="flex-1 overflow-y-auto px-6 py-5 min-h-[340px]">
                            {step === 1 && (
                                <div className="space-y-5 animate-in fade-in duration-200">
                                    <div>
                                        <h4 className="text-sm font-bold text-slate-800">Select Document</h4>
                                        <p className="text-xs text-slate-500 mt-1">Add a title and choose a PDF, DOC, DOCX, or TXT file or a Google Doc link.</p>
                                    </div>

                                    <div className="flex bg-slate-100 p-1 rounded-lg">
                                        <button
                                            type="button"
                                            onClick={() => setSourceType('FILE')}
                                            className={`flex-1 py-1.5 text-[10px] font-bold rounded uppercase tracking-wider transition-all ${
                                                sourceType === 'FILE' ? 'bg-white shadow-sm text-primary' : 'text-slate-400 hover:text-slate-600'
                                            }`}
                                        >
                                            Local Document
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setSourceType('URL')}
                                            className={`flex-1 py-1.5 text-[10px] font-bold rounded uppercase tracking-wider transition-all ${
                                                sourceType === 'URL' ? 'bg-white shadow-sm text-primary' : 'text-slate-400 hover:text-slate-600'
                                            }`}
                                        >
                                            Google Doc Link
                                        </button>
                                    </div>

                                    <div>
                                        <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">Document Title</label>
                                        <input
                                            type="text"
                                            value={title}
                                            onChange={(e) => setTitle(e.target.value)}
                                            placeholder="e.g. Master Service Agreement 2026"
                                            className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-4 focus:ring-primary/5 focus:border-primary/50 focus:outline-none transition-all text-xs font-medium text-slate-700"
                                        />
                                    </div>

                                    <div>
                                        <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">Description</label>
                                        <textarea
                                            value={description}
                                            onChange={(e) => setDescription(e.target.value)}
                                            rows={3}
                                            placeholder="What is this document for?"
                                            className="w-full px-3 py-2 border border-slate-200 rounded-lg focus:ring-4 focus:ring-primary/5 focus:border-primary/50 focus:outline-none transition-all text-xs font-medium text-slate-700 resize-y"
                                        />
                                    </div>

                                    {sourceType === 'FILE' ? (
                                        <div>
                                            <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">Source Document</label>
                                            <div className="border-2 border-dashed border-slate-200 rounded-lg p-8 flex flex-col items-center justify-center bg-slate-50/50 hover:bg-slate-50 transition-colors relative cursor-pointer group">
                                                <input
                                                    type="file"
                                                    accept={DOCUMENT_FILE_ACCEPT}
                                                    onChange={(e) => {
                                                        const selectedFile = e.target.files?.[0];
                                                        if (!selectedFile) return;
                                                        if (!isSupportedDocumentFile(selectedFile)) {
                                                            setStepError('Unsupported file format. Choose PDF, DOC, DOCX, or TXT.');
                                                            e.target.value = '';
                                                            return;
                                                        }
                                                        if (selectedFile.size > MAX_DOCUMENT_SIZE_BYTES) {
                                                            setStepError('The document exceeds the 25MB size limit.');
                                                            e.target.value = '';
                                                            return;
                                                        }
                                                        setStepError('');
                                                        setFile(selectedFile);
                                                        setTitle(getTitleFromFileName(selectedFile.name));
                                                    }}
                                                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                                                />
                                                <Upload size={24} className="text-slate-400 group-hover:text-primary transition-colors mb-2" />
                                                <span className="text-xs font-bold text-slate-700">Choose PDF, DOC, DOCX, or TXT</span>
                                                <span className="text-[9px] text-slate-400 mt-1 uppercase tracking-wider font-semibold">Max limit 25MB</span>
                                            </div>
                                            {file && (
                                                <p className="mt-2 text-[10px] text-emerald font-bold flex items-center gap-1">
                                                    <FileText size={12} /> {file.name}
                                                </p>
                                            )}
                                        </div>
                                    ) : (
                                        <div>
                                            <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">Google Doc URL</label>
                                            <input
                                                type="url"
                                                value={googleUrl}
                                                onChange={(e) => setGoogleUrl(e.target.value)}
                                                placeholder="https://docs.google.com/document/d/..."
                                                className="w-full px-3 py-2 border border-slate-200 bg-slate-50/20 rounded-lg focus:ring-4 focus:ring-primary/5 focus:border-primary/50 focus:outline-none transition-all text-xs font-medium text-slate-700"
                                            />
                                        </div>
                                    )}

                                    <div>
                                        <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">Who needs to sign?</label>
                                        <div className="grid grid-cols-2 gap-3">
                                            {SIGN_MODES.map((mode) => {
                                                const ModeIcon = mode.icon;
                                                const isSelected = signMode === mode.id;
                                                return (
                                                    <button
                                                        key={mode.id}
                                                        type="button"
                                                        onClick={() => setSignMode(mode.id)}
                                                        aria-pressed={isSelected}
                                                        className={cn(
                                                            'border-2 rounded-lg p-4 flex flex-col items-center gap-2 transition-all',
                                                            isSelected
                                                                ? 'border-primary bg-primary/5 ring-4 ring-primary/10'
                                                                : 'border-slate-200 bg-white hover:border-slate-300 hover:shadow-sm'
                                                        )}
                                                    >
                                                        <ModeIcon size={26} className={isSelected ? 'text-primary' : 'text-slate-400'} />
                                                        <span className={cn(
                                                            'text-[10px] font-black uppercase tracking-wider',
                                                            isSelected ? 'text-primary' : 'text-slate-600'
                                                        )}>
                                                            {mode.label}
                                                        </span>
                                                        <span className="text-[9px] text-slate-400 font-medium text-center leading-tight">{mode.hint}</span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </div>
                            )}

                            {step === 2 && (
                                <div className="space-y-5 animate-in fade-in duration-200">
                                    <div>
                                        <h4 className="text-sm font-bold text-slate-800">Select Reviewers & Approvers</h4>
                                        <p className="text-xs text-slate-500 mt-1">
                                            {signMode === 'ME_OTHERS'
                                                ? 'Add the other reviewers and approvers. You will also sign as a Signer.'
                                                : 'Add each signer by name, email and role — at least one reviewer and one approver.'}
                                        </p>
                                    </div>

                                    {signMode === 'ME_OTHERS' && (
                                        <div className="border border-primary/20 bg-primary/5 rounded-lg p-3 flex items-center gap-2.5">
                                            <Info size={14} className="text-primary shrink-0" />
                                            <p className="text-[10px] text-slate-600 font-medium">
                                                <strong className="text-slate-800">{meName}</strong> (you) will be added as a Signer, independently of your Reviewer or Approver roles.
                                            </p>
                                        </div>
                                    )}

                                    <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/30 space-y-3">
                                        <div className="grid grid-cols-1 sm:grid-cols-[130px_1fr_1fr_auto] gap-2 items-end">
                                            <div>
                                                <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">Role</label>
                                                <select
                                                    value={signerRole}
                                                    onChange={(e) => setSignerRole(e.target.value)}
                                                    className="w-full px-2.5 py-2 border border-slate-200 bg-white rounded-lg focus:ring-4 focus:ring-primary/5 focus:border-primary/50 focus:outline-none transition-all text-xs font-bold text-slate-700"
                                                >
                                                    <option value="Reviewer">Reviewer</option>
                                                    <option value="Approver">Approver</option>
                                                </select>
                                            </div>
                                            <div className="relative">
                                                <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">Name</label>
                                                <input
                                                    type="text"
                                                    value={signerName}
                                                    onChange={(e) => {
                                                        setSignerName(e.target.value);
                                                        setActiveSignerInput('name');
                                                        setAddError('');
                                                    }}
                                                    onFocus={() => setActiveSignerInput('name')}
                                                    onBlur={() => setActiveSignerInput(null)}
                                                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddSigner(); } }}
                                                    placeholder="e.g. Clara Singh"
                                                    className="w-full px-3 py-2 border border-slate-200 bg-white rounded-lg focus:ring-4 focus:ring-primary/5 focus:border-primary/50 focus:outline-none transition-all text-xs font-medium text-slate-700"
                                                />
                                                {activeSignerInput === 'name' && getSignerSuggestions(signerName, 'name').length > 0 && (
                                                    <div className="absolute z-20 top-full mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
                                                        {getSignerSuggestions(signerName, 'name').map((user) => (
                                                            <button
                                                                key={user.user_id}
                                                                type="button"
                                                                onMouseDown={(e) => e.preventDefault()}
                                                                onClick={() => selectSignerSuggestion(user)}
                                                                className="block w-full px-3 py-2 text-left hover:bg-slate-50"
                                                            >
                                                                <span className="block text-xs font-semibold text-slate-700">{user.full_name}</span>
                                                                <span className="block text-[10px] text-slate-400">{user.email}</span>
                                                                {getUserWorkflowRoles(user).length > 0 && (
                                                                    <span className="block text-[9px] font-semibold text-primary">
                                                                        {getUserWorkflowRoles(user).join(' · ')}
                                                                    </span>
                                                                )}
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                            <div className="relative">
                                                <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">Email</label>
                                                <input
                                                    type="email"
                                                    value={signerEmail}
                                                    onChange={(e) => handleSignerEmailChange(e.target.value)}
                                                    onFocus={() => setActiveSignerInput('email')}
                                                    onBlur={() => setActiveSignerInput(null)}
                                                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddSigner(); } }}
                                                    placeholder="name@docsigner.corp"
                                                    className="w-full px-3 py-2 border border-slate-200 bg-white rounded-lg focus:ring-4 focus:ring-primary/5 focus:border-primary/50 focus:outline-none transition-all text-xs font-medium text-slate-700"
                                                />
                                                {activeSignerInput === 'email' && getSignerSuggestions(signerEmail, 'email').length > 0 && (
                                                    <div className="absolute z-20 top-full mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
                                                        {getSignerSuggestions(signerEmail, 'email').map((user) => (
                                                            <button
                                                                key={user.user_id}
                                                                type="button"
                                                                onMouseDown={(e) => e.preventDefault()}
                                                                onClick={() => selectSignerSuggestion(user)}
                                                                className="block w-full px-3 py-2 text-left hover:bg-slate-50"
                                                            >
                                                                <span className="block text-xs font-semibold text-slate-700">{user.full_name}</span>
                                                                <span className="block text-[10px] text-slate-400">{user.email}</span>
                                                                {getUserWorkflowRoles(user).length > 0 && (
                                                                    <span className="block text-[9px] font-semibold text-primary">
                                                                        {getUserWorkflowRoles(user).join(' · ')}
                                                                    </span>
                                                                )}
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                            <button
                                                type="button"
                                                onClick={handleAddSigner}
                                                className="btn-primary h-[34px] text-[11px] whitespace-nowrap"
                                            >
                                                <Plus size={13} /> Add
                                            </button>
                                        </div>
                                        {addError && (
                                            <p className="text-[10px] font-semibold text-ruby">{addError}</p>
                                        )}
                                        <p className="text-[9px] text-slate-400 font-medium">
                                            Suggestions reflect each user&apos;s assigned workflow roles. Each user can have only one role per document.
                                        </p>
                                    </div>

                                    <div>
                                        <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">
                                            Added signers ({selectedSigners.length})
                                        </label>
                                        {selectedSigners.length > 0 ? (
                                            <div className="flex flex-wrap gap-2">
                                                {selectedSigners.map((signer) => (
                                                    <span
                                                        key={`${signer.assignment}-${signer.user_id}`}
                                                        className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full border border-slate-200 bg-white text-[11px] font-semibold text-slate-700"
                                                    >
                                                        {signer.full_name}
                                                        <span className={`text-[8px] font-black uppercase tracking-wider ${signer.assignment === 'Approver' ? 'text-emerald' : 'text-primary'}`}>
                                                            {signer.assignment}
                                                        </span>
                                                        {signer.assignment !== 'Signer' && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleRemoveSigner(signer)}
                                                                title="Remove signer"
                                                                className="p-0.5 rounded-full text-slate-400 hover:text-ruby hover:bg-ruby/10 transition-colors"
                                                            >
                                                                <X size={11} />
                                                            </button>
                                                        )}
                                                    </span>
                                                ))}
                                            </div>
                                        ) : (
                                            <p className="text-[11px] text-slate-400 italic">No signers added yet.</p>
                                        )}
                                    </div>
                                </div>
                            )}

                            {step === 3 && (
                                <div className="space-y-4 animate-in fade-in duration-200">
                                    <div className="flex items-start justify-between gap-3">
                                        <div>
                                            <h4 className="text-sm font-bold text-slate-800">Sign Placement</h4>
                                            <p className="text-xs text-slate-500 mt-1">Click a stakeholder to drop their colored box, then drag it anywhere on the document pages.</p>
                                        </div>
                                        <div className="shrink-0 text-right">
                                            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full bg-primary/5 text-[9px] font-black uppercase tracking-wider text-primary">
                                                {placedCount}/{signerCards.length} placed
                                            </span>
                                            {placedCount > 0 && (
                                                <button
                                                    type="button"
                                                    onClick={clearPlacements}
                                                    className="block ml-auto mt-1.5 text-[9px] font-bold uppercase tracking-wider text-slate-400 hover:text-ruby transition-colors"
                                                >
                                                    Clear all
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-4">
                                        <div className={cn(
                                            'border border-slate-200 rounded-lg p-3 bg-slate-50/40 flex flex-col min-h-0',
                                            sourceType === 'FILE' && file ? 'md:h-[520px]' : 'md:h-[440px]'
                                        )}>
                                            <div className="flex items-center justify-between mb-2.5">
                                                <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">Stakeholders</p>
                                                <span className="text-[8px] font-bold text-slate-400">Click to place</span>
                                            </div>
                                            <div className="space-y-1.5 flex-1 overflow-y-auto pr-0.5">
                                                {signerCards.map((signer) => {
                                                    const isPlaced = !!placements[signer.key];
                                                    return (
                                                        <button
                                                            key={signer.key}
                                                            type="button"
                                                            onClick={() => focusSigner(signer)}
                                                            title={isPlaced ? 'Click to highlight its placement box' : 'Click to drop a signature box'}
                                                            style={{
                                                                borderColor: isPlaced ? `${signer.color}55` : undefined,
                                                                backgroundColor: isPlaced ? `${signer.color}0A` : undefined,
                                                            }}
                                                            className={cn(
                                                                'w-full p-2.5 rounded-lg border flex items-center gap-2 text-left transition-all',
                                                                isPlaced
                                                                    ? 'border-solid shadow-sm'
                                                                    : 'border-slate-200 bg-white hover:border-slate-300 hover:shadow-sm'
                                                            )}
                                                        >
                                                            <div
                                                                className="w-7 h-7 rounded-full flex items-center justify-center text-[10px] font-black shrink-0"
                                                                style={{ backgroundColor: `${signer.color}1A`, color: signer.color }}
                                                            >
                                                                {signer.full_name.charAt(0)}
                                                            </div>
                                                            <div className="min-w-0 flex-1">
                                                                <div className="text-[11px] font-bold text-slate-800 truncate">{signer.full_name}</div>
                                                                <div className="text-[8px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1">
                                                                    {signer.assignment}
                                                                    {isPlaced && (
                                                                        <span style={{ color: signer.color }}>· Placed</span>
                                                                    )}
                                                                </div>
                                                            </div>
                                                            {isPlaced ? (
                                                                <CheckCircle size={13} className="shrink-0" style={{ color: signer.color }} />
                                                            ) : (
                                                                <span
                                                                    className="w-5 h-5 rounded-full flex items-center justify-center shrink-0"
                                                                    style={{ backgroundColor: `${signer.color}14`, color: signer.color }}
                                                                >
                                                                    <Plus size={11} />
                                                                </span>
                                                            )}
                                                        </button>
                                                    );
                                                })}
                                                {signerCards.length === 0 && (
                                                    <p className="text-[11px] text-slate-400 italic">No signers selected yet.</p>
                                                )}
                                            </div>
                                            <div className="mt-3 p-2.5 bg-primary/5 rounded-lg border border-primary/10 flex items-start gap-2">
                                                <MousePointer2 size={13} className="text-primary mt-0.5 shrink-0" />
                                                <p className="text-[9px] text-slate-500 leading-relaxed">
                                                    Each person gets a unique color. Pick a page with the canvas controls, click a stakeholder, then drag the box anywhere inside the page; press <strong className="text-primary">Delete</strong> to remove one.
                                                </p>
                                            </div>
                                        </div>

                                        <SignPlacementCanvas
                                            title={title}
                                            sourceLabel={sourceLabel}
                                            file={sourceType === 'FILE' ? file : null}
                                            previewUrl={sourceType === 'URL' ? getGoogleDocsPreviewUrl(googleUrl) : ''}
                                            boxes={placementBoxes}
                                            onMove={movePlacement}
                                            onRemove={removePlacement}
                                            focusedKey={focusedPlacement}
                                            activePage={activePlacementPage}
                                            onPageChange={setActivePlacementPage}
                                            className={sourceType === 'FILE' && file ? 'h-[420px] sm:h-[520px]' : 'h-[440px]'}
                                        />
                                    </div>
                                </div>
                            )}

                            {step === 4 && (
                                <div className="space-y-5 animate-in fade-in duration-200">
                                    <div>
                                        <h4 className="text-sm font-bold text-slate-800">Preview & Save</h4>
                                        <p className="text-xs text-slate-500 mt-1">Save this document to your workflow as a browser-only draft. Reviewers will not see it until you publish.</p>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                        <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/40">
                                            <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-2">Document</p>
                                            <p className="text-sm font-bold text-slate-800 break-words">{title || 'Untitled'}</p>
                                            {description && <p className="text-[11px] text-slate-500 mt-1 break-words">{description}</p>}
                                            {department && <p className="text-[10px] text-slate-500 mt-1">{department}</p>}
                                            <p className="text-[11px] text-slate-500 mt-1 flex items-center gap-1 min-w-0">
                                                <FileText size={12} className="shrink-0" />
                                                <span className="truncate">
                                                    {sourceType === 'FILE' ? (file?.name || 'No file selected') : googleUrl || 'No URL entered'}
                                                </span>
                                            </p>
                                        </div>
                                        <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/40">
                                            <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-2">Workflow</p>
                                            <p className="text-[11px] text-slate-600">
                                                <span className="font-bold text-slate-800">{selectedReviewerUsers.length}</span> reviewer{selectedReviewerUsers.length === 1 ? '' : 's'}
                                                {' · '}
                                                <span className="font-bold text-slate-800">{selectedApproverUsers.length}</span> approver{selectedApproverUsers.length === 1 ? '' : 's'}
                                            </p>
                                            <p className="text-[10px] text-slate-500 mt-2 flex items-center gap-1.5">
                                                <CheckCircle size={11} className="text-emerald shrink-0" />
                                                All {placedCount} signature areas placed across {placedPageCount} {placedPageCount === 1 ? 'page' : 'pages'}.
                                            </p>
                                        </div>
                                    </div>

                                    <div className="border border-slate-200 rounded-lg p-4">
                                        <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-3">Assigned people</p>
                                        <div className="flex flex-wrap gap-2">
                                            {signerCards.map((signer) => (
                                                <span
                                                    key={signer.key}
                                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold text-slate-700"
                                                    style={{ borderColor: `${signer.color}40`, backgroundColor: `${signer.color}0A` }}
                                                >
                                                    <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: signer.color }} />
                                                    {signer.full_name}
                                                    <span className="text-[8px] uppercase tracking-wider text-slate-400">{signer.assignment}</span>
                                                </span>
                                            ))}
                                        </div>
                                    </div>

                                    <div className="border border-slate-200 rounded-lg p-4 space-y-3">
                                        <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">
                                            CCs <span className="text-slate-300 normal-case tracking-normal font-bold">(optional)</span>
                                        </p>
                                        <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 items-end">
                                            <div>
                                                <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">Name</label>
                                                <input
                                                    type="text"
                                                    value={ccName}
                                                    onChange={(e) => { setCcName(e.target.value); setCcError(''); }}
                                                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddCc(); } }}
                                                    placeholder="Enter CC name"
                                                    className="w-full px-3 py-2 border border-slate-200 bg-white rounded-lg focus:ring-4 focus:ring-primary/5 focus:border-primary/50 focus:outline-none transition-all text-xs font-medium text-slate-700"
                                                />
                                            </div>
                                            <div>
                                                <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">Email</label>
                                                <input
                                                    type="email"
                                                    value={ccEmail}
                                                    onChange={(e) => { setCcEmail(e.target.value); setCcError(''); }}
                                                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAddCc(); } }}
                                                    placeholder="manager@company.com"
                                                    className="w-full px-3 py-2 border border-slate-200 bg-white rounded-lg focus:ring-4 focus:ring-primary/5 focus:border-primary/50 focus:outline-none transition-all text-xs font-medium text-slate-700"
                                                />
                                            </div>
                                            <button
                                                type="button"
                                                onClick={handleAddCc}
                                                className="btn-secondary h-[34px] text-[11px] whitespace-nowrap"
                                            >
                                                <Plus size={13} /> Add CC
                                            </button>
                                        </div>
                                        {ccError && (
                                            <p className="text-[10px] font-semibold text-ruby">{ccError}</p>
                                        )}
                                        {ccList.length > 0 && (
                                            <div className="flex flex-wrap gap-2">
                                                {ccList.map((cc) => (
                                                    <span
                                                        key={cc.email}
                                                        className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full border border-slate-200 bg-white text-[11px] font-semibold text-slate-700"
                                                    >
                                                        {cc.name || cc.email}
                                                        <span className="text-[8px] font-black uppercase tracking-wider text-slate-400">{cc.email}</span>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleRemoveCc(cc.email)}
                                                            title="Remove CC"
                                                            className="p-0.5 rounded-full text-slate-400 hover:text-ruby hover:bg-ruby/10 transition-colors"
                                                        >
                                                            <X size={11} />
                                                        </button>
                                                    </span>
                                                ))}
                                            </div>
                                        )}
                                        <p className="text-[9px] text-slate-400 font-medium">
                                            CCs only receive the notification email — they are not asked to sign, so any email address works.
                                        </p>
                                    </div>

                                    <div className="border border-slate-200 rounded-lg p-4 space-y-3">
                                        <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">Email to signers</p>
                                        <div>
                                            <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">Title</label>
                                            <input
                                                type="text"
                                                value={emailSubject}
                                                onChange={(e) => setEmailSubject(e.target.value)}
                                                placeholder={`Signature requested: ${title || 'your document'}`}
                                                className="w-full px-3 py-2 border border-slate-200 bg-white rounded-lg focus:ring-4 focus:ring-primary/5 focus:border-primary/50 focus:outline-none transition-all text-xs font-medium text-slate-700"
                                            />
                                        </div>
                                        <div>
                                            <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest block mb-1.5">
                                                Message <span className="text-slate-300 normal-case tracking-normal font-bold">(optional)</span>
                                            </label>
                                            <textarea
                                                value={emailMessage}
                                                onChange={(e) => setEmailMessage(e.target.value)}
                                                rows={3}
                                                placeholder="Add a short note for the signers…"
                                                className="w-full px-3 py-2 border border-slate-200 bg-white rounded-lg focus:ring-4 focus:ring-primary/5 focus:border-primary/50 focus:outline-none transition-all text-xs font-medium text-slate-700 resize-none"
                                            />
                                        </div>
                                    </div>

                                    <div className="border border-slate-200 rounded-lg overflow-hidden">
                                        <div className="px-4 py-2.5 border-b border-slate-100 bg-slate-50/50 flex items-center justify-between gap-2">
                                            <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                                                <FileSignature size={12} /> Placement preview
                                            </p>
                                            <span className="text-[9px] font-bold text-slate-400">All pages · {placedCount} zones</span>
                                        </div>
                                        <div className="p-3 bg-slate-100/60">
                                            <SignPlacementCanvas
                                                title={title}
                                                sourceLabel={sourceLabel}
                                                file={sourceType === 'FILE' ? file : null}
                                                previewUrl={sourceType === 'URL' ? getGoogleDocsPreviewUrl(googleUrl) : ''}
                                                boxes={placementBoxes}
                                                compact
                                                interactive={false}
                                                className={sourceType === 'FILE' && file ? 'h-[400px]' : 'h-[320px]'}
                                            />
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-between gap-3 bg-white shrink-0">
                            <button
                                type="button"
                                onClick={goBack}
                                disabled={step === 1}
                                className="btn-secondary h-10 text-xs disabled:opacity-40 disabled:pointer-events-none"
                            >
                                <ArrowLeft size={14} /> Back
                            </button>

                            <div className="flex items-center gap-3">
                                {stepError && (
                                    <p className="text-[11px] font-semibold text-ruby max-w-[220px] text-right">{stepError}</p>
                                )}
                                {step < STEPS.length ? (
                                    <button type="button" onClick={goNext} disabled={loading} className="btn-primary h-10 text-xs disabled:opacity-50">
                                        {loading ? 'Fetching PDF...' : <>Next <ArrowRight size={14} /></>}
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={handleSubmit}
                                        disabled={loading}
                                        className="btn-primary h-10 text-xs disabled:opacity-50"
                                    >
                                        {loading ? 'Saving...' : (
                                            <>
                                                <FileText size={14} /> Save to Workflow
                                            </>
                                        )}
                                    </button>
                                )}
                            </div>
                        </div>
                </>
            </div>
        </div>
    );
};

export default UploadModal;
