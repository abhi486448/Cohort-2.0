import React, { useCallback, useEffect, useRef, useState } from "react";
import { FaceLandmarker, FilesetResolver } from "@mediapipe/tasks-vision";
import "../style/style.css";

export default function FaceExpression() {
    const videoRef = useRef(null);
    const landmarkerRef = useRef(null);
    const streamRef = useRef(null);

    const [expression, setExpression] = useState("Not detected yet");
    const [error, setError] = useState("");
    const [isReady, setIsReady] = useState(false);

    const start = useCallback(async (isActive) => {
        const vision = await FilesetResolver.forVisionTasks(
            "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm"
        );

        const landmarker = await FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
                modelAssetPath:
                    "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
            },
            runningMode: "VIDEO",
            numFaces: 1,
            outputFaceBlendshapes: true,
        });

        if (!isActive()) {
            landmarker.close();
            return;
        }

        landmarkerRef.current = landmarker;

        const stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: "user", width: 640, height: 480 },
            audio: false,
        });

        if (!isActive()) {
            stream.getTracks().forEach((track) => track.stop());
            return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
            videoRef.current.srcObject = stream;
            await videoRef.current.play();
        }

        if (isActive()) setIsReady(true);
    }, []);

    const detectExpression = useCallback(() => {
        const video = videoRef.current;
        const detector = landmarkerRef.current;

        if (!video || !detector || video.readyState < 2) {
            setError("Camera is not ready yet. Please try again.");
            return;
        }

        try {
            const result = detector.detectForVideo(video, performance.now());
            const categories = result.faceBlendshapes?.[0]?.categories ?? [];
            const values = Object.fromEntries(
                categories.map(({ categoryName, score }) => [categoryName, score])
            );

            setExpression(getExpression(values));
            setError("");
        } catch (err) {
            setError(
                err instanceof Error ? err.message : "Unable to detect expression"
            );
        }
    }, []);

    useEffect(() => {
        let cancelled = false;

        async function initialize() {
            try {
                await start(() => !cancelled);
            } catch (err) {
                if (!cancelled) {
                    setError(
                        err instanceof Error
                            ? err.message
                            : "Unable to start detection"
                    );
                    streamRef.current?.getTracks().forEach((track) => track.stop());
                    streamRef.current = null;
                    if (videoRef.current) videoRef.current.srcObject = null;
                    landmarkerRef.current?.close();
                    landmarkerRef.current = null;
                }
            }
        }

        void initialize();

        return () => {
            cancelled = true;
            streamRef.current?.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
            landmarkerRef.current?.close();
            landmarkerRef.current = null;
            if (videoRef.current) videoRef.current.srcObject = null;
        };
    }, [start]);

    return (
        <div style={{ maxWidth: 420, margin: "30px auto", fontFamily: "sans-serif" }}>
            <h2>Facial Expression Detector</h2>

            <video
                ref={videoRef}
                autoPlay
                muted
                playsInline
                style={{
                    width: "100%",
                    borderRadius: 12,
                    transform: "scaleX(-1)",
                    background: "#222",
                }}
            />

            <button
                type="button"
                onClick={detectExpression}
                disabled={!isReady}
                style={{ marginTop: 12, padding: "10px 16px" }}
            >
                Detect Expression
            </button>

            <h3>Detected Expression: {expression}</h3>

            {error && (
                <p role="alert" style={{ color: "#d93025", fontWeight: "bold" }}>
                    Error: {error}
                </p>
            )}
        </div>
    );
}

function getExpression(scores) {
    if (!scores || Object.keys(scores).length === 0) {
        return "No face detected";
    }

    const get = (key) => Number(scores[key] ?? 0);

    // Ignore full blinks so they don't pollute Sad/Squint checks
    const blinkAvg = (get("eyeBlinkLeft") + get("eyeBlinkRight")) / 2;
    const isFullBlink = blinkAvg >= 0.65;

    // 1. Happy
    const smileLeft = get("mouthSmileLeft");
    const smileRight = get("mouthSmileRight");
    const smileAvg = (smileLeft + smileRight) / 2;
    const upperLipLift = Math.max(get("mouthUpperUpLeft"), get("mouthUpperUpRight"));

    if (smileAvg >= 0.42 || (smileAvg >= 0.32 && upperLipLift >= 0.45)) {
        return "Happy 😊";
    }

    // 2. Surprised (guard against mouthPucker pout being misread as Surprised)
    const jawOpen = get("jawOpen");
    const mouthPucker = get("mouthPucker");
    const browUp = Math.max(
        get("browOuterUpLeft"),
        get("browOuterUpRight"),
        get("browInnerUp")
    );
    const isPoutSad = mouthPucker >= 0.45 && jawOpen < 0.18;

    if (
        !isPoutSad &&
        jawOpen >= 0.22 &&
        (browUp >= 0.22 || get("mouthFunnel") >= 0.12)
    ) {
        return "Surprised 😮";
    }

    // 3. Sad (pout + down-gaze, squint/down-gaze combo, or frown/brow cues)
    if (!isFullBlink) {
        const lookDownAvg = (get("eyeLookDownLeft") + get("eyeLookDownRight")) / 2;
        const squintAvg = (get("eyeSquintLeft") + get("eyeSquintRight")) / 2;
        const frownAvg = (get("mouthFrownLeft") + get("mouthFrownRight")) / 2;
        const browInnerUp = get("browInnerUp");
        const lowerLipSad = Math.max(get("mouthShrugLower"), get("mouthRollLower"));

        const sadByPout = mouthPucker >= 0.45 && lookDownAvg >= 0.35;

        const sadByAbsolute =
            smileAvg < 0.2 &&
            ((lookDownAvg >= 0.05 && squintAvg >= 0.42) ||
                (squintAvg >= 0.5 && lookDownAvg >= 0.035));

        const sadByMouthOrBrow =
            frownAvg >= 0.012 || (browInnerUp >= 0.14 && lowerLipSad >= 0.0012);

        if (sadByPout || sadByMouthOrBrow || sadByAbsolute) {
            return "Sad 😢";
        }
    }

    return "Normal 😐";
}
