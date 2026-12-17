import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  PhoneOff,
  ShieldCheck,
  Video,
  VideoOff,
} from 'lucide-react';
import type { CallParticipant, UserProfile } from '../types';

interface GroupVideoCallPanelProps {
  groupId: string;
  user: UserProfile;
  canCollaborate: boolean;
  activeCallPeers: CallParticipant[];
  latestWsEvent: { event: string; groupId?: string; [key: string]: unknown } | null;
  sendWsMessage: (payload: Record<string, unknown>) => boolean;
}

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

const RemoteVideoTile: React.FC<{
  peer: CallParticipant;
  stream: MediaStream | undefined;
}> = ({ peer, stream }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (stream && el.srcObject !== stream) {
      el.srcObject = stream;
    } else if (!stream) {
      el.srcObject = null;
    }
  }, [stream]);

  const hasLiveVideo =
    Boolean(stream && stream.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled)) &&
    (!peer.videoOff || Boolean(peer.screenSharing));

  return (
    <div className="relative rounded-2xl overflow-hidden bg-slate-900 border border-slate-700/70 aspect-video flex items-center justify-center">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        className={`w-full h-full object-cover ${hasLiveVideo ? 'block' : 'hidden'}`}
      />
      {!hasLiveVideo && (
        <div className="flex flex-col items-center gap-2 p-4 text-center">
          <img
            src={peer.avatarUrl || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
            alt={peer.fullName}
            referrerPolicy="no-referrer"
            className="w-12 h-12 rounded-full object-cover border-2 border-[#D4AF37]/60"
          />
          <span className="text-xs font-medium text-white truncate max-w-[160px]">{peer.fullName}</span>
          <span className="text-[10px] text-slate-400">
            {peer.videoOff ? 'Camera off' : 'Connecting video...'}
          </span>
        </div>
      )}
      <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-1.5 px-2.5 py-1 rounded-lg bg-slate-950/75 backdrop-blur-sm text-white text-[11px]">
        <div className="flex items-center gap-1.5 min-w-0">
          {peer.role === 'super_admin' && (
            <ShieldCheck className="w-3.5 h-3.5 text-[#F3D37A] shrink-0" />
          )}
          <span className="truncate font-medium">{peer.fullName}</span>
          {peer.screenSharing && (
            <span className="px-1.5 py-0.5 rounded bg-blue-600/80 text-[9px] font-semibold">Screen</span>
          )}
        </div>
        {peer.audioMuted ? (
          <MicOff className="w-3.5 h-3.5 text-red-400 shrink-0" />
        ) : (
          <Mic className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        )}
      </div>
    </div>
  );
};

export const GroupVideoCallPanel: React.FC<GroupVideoCallPanelProps> = ({
  groupId,
  user,
  canCollaborate,
  activeCallPeers,
  latestWsEvent,
  sendWsMessage,
}) => {
  const [inCall, setInCall] = useState(false);
  const [joining, setJoining] = useState(false);
  const [audioMuted, setAudioMuted] = useState(false);
  const [videoOff, setVideoOff] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [callError, setCallError] = useState('');
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const inCallRef = useRef(false);
  const audioMutedRef = useRef(false);
  const videoOffRef = useRef(false);
  const screenSharingRef = useRef(false);

  useEffect(() => {
    inCallRef.current = inCall;
  }, [inCall]);

  useEffect(() => {
    const el = localVideoRef.current;
    if (!el) return;
    if (screenSharing && screenStreamRef.current) {
      el.srcObject = screenStreamRef.current;
    } else if (localStreamRef.current) {
      el.srcObject = localStreamRef.current;
    } else {
      el.srcObject = null;
    }
  }, [inCall, screenSharing, videoOff]);

  function cleanupCallResources(notifyServer: boolean) {
    if (notifyServer && inCallRef.current) {
      sendWsMessage({ event: 'rtc:leave', groupId });
    }
    for (const pc of pcsRef.current.values()) {
      try {
        pc.close();
      } catch {
        // ignore
      }
    }
    pcsRef.current.clear();
    pendingIceRef.current.clear();
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    inCallRef.current = false;
    setInCall(false);
    setScreenSharing(false);
    screenSharingRef.current = false;
    setRemoteStreams({});
  }

  // Clean up when leaving group or unmounting
  useEffect(() => {
    return () => {
      cleanupCallResources(true);
    };
  }, [groupId]);

  function getOrCreatePeerConnection(remoteUserId: string): RTCPeerConnection {
    const existing = pcsRef.current.get(remoteUserId);
    if (existing) return existing;

    const pc = new RTCPeerConnection(ICE_SERVERS);
    pcsRef.current.set(remoteUserId, pc);

    const streamToSend = localStreamRef.current;
    if (streamToSend) {
      streamToSend.getTracks().forEach((track) => {
        pc.addTrack(track, streamToSend);
      });
    }
    if (screenStreamRef.current) {
      const screenVideoTrack = screenStreamRef.current.getVideoTracks()[0];
      if (screenVideoTrack) {
        const videoSender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (videoSender) {
          void videoSender.replaceTrack(screenVideoTrack);
        } else {
          pc.addTrack(screenVideoTrack, screenStreamRef.current);
        }
      }
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        sendWsMessage({
          event: 'rtc:ice-candidate',
          groupId,
          targetUserId: remoteUserId,
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (event) => {
      const [stream] = event.streams;
      if (stream) {
        setRemoteStreams((prev) => ({ ...prev, [remoteUserId]: stream }));
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        pcsRef.current.delete(remoteUserId);
        setRemoteStreams((prev) => {
          const next = { ...prev };
          delete next[remoteUserId];
          return next;
        });
      }
    };

    return pc;
  }

  async function flushPendingIce(remoteUserId: string, pc: RTCPeerConnection) {
    const queued = pendingIceRef.current.get(remoteUserId);
    if (!queued || queued.length === 0) return;
    pendingIceRef.current.delete(remoteUserId);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // ignore stale ICE candidate
      }
    }
  }

  // Handle incoming WebRTC signaling events over WebSocket
  useEffect(() => {
    if (!latestWsEvent || latestWsEvent.groupId !== groupId) return;
    const ev = latestWsEvent.event;

    if (ev === 'rtc:peers' && inCallRef.current) {
      const peers = Array.isArray(latestWsEvent.peers) ? (latestWsEvent.peers as CallParticipant[]) : [];
      void (async () => {
        for (const peer of peers) {
          if (peer.userId === user.id) continue;
          const pc = getOrCreatePeerConnection(peer.userId);
          try {
            const offer = await pc.createOffer({
              offerToReceiveAudio: true,
              offerToReceiveVideo: true,
            });
            await pc.setLocalDescription(offer);
            sendWsMessage({
              event: 'rtc:offer',
              groupId,
              targetUserId: peer.userId,
              sdp: pc.localDescription,
            });
          } catch {
            // ignore peer offer error
          }
        }
      })();
      return;
    }

    if (ev === 'rtc:offer' && inCallRef.current) {
      const fromUserId = typeof latestWsEvent.fromUserId === 'string' ? latestWsEvent.fromUserId : '';
      const sdp = latestWsEvent.sdp as RTCSessionDescriptionInit | undefined;
      if (!fromUserId || !sdp) return;
      void (async () => {
        const pc = getOrCreatePeerConnection(fromUserId);
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
          await flushPendingIce(fromUserId, pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          sendWsMessage({
            event: 'rtc:answer',
            groupId,
            targetUserId: fromUserId,
            sdp: pc.localDescription,
          });
        } catch {
          // ignore SDP negotiation race
        }
      })();
      return;
    }

    if (ev === 'rtc:answer' && inCallRef.current) {
      const fromUserId = typeof latestWsEvent.fromUserId === 'string' ? latestWsEvent.fromUserId : '';
      const sdp = latestWsEvent.sdp as RTCSessionDescriptionInit | undefined;
      if (!fromUserId || !sdp) return;
      const pc = pcsRef.current.get(fromUserId);
      if (!pc) return;
      void (async () => {
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
          await flushPendingIce(fromUserId, pc);
        } catch {
          // ignore
        }
      })();
      return;
    }

    if (ev === 'rtc:ice-candidate' && inCallRef.current) {
      const fromUserId = typeof latestWsEvent.fromUserId === 'string' ? latestWsEvent.fromUserId : '';
      const candidate = latestWsEvent.candidate as RTCIceCandidateInit | undefined;
      if (!fromUserId || !candidate) return;
      const pc = pcsRef.current.get(fromUserId);
      if (pc && pc.remoteDescription) {
        void pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      } else {
        const queue = pendingIceRef.current.get(fromUserId) || [];
        queue.push(candidate);
        pendingIceRef.current.set(fromUserId, queue);
      }
      return;
    }

    if (ev === 'rtc:peer-left') {
      const leftUserId = typeof latestWsEvent.userId === 'string' ? latestWsEvent.userId : '';
      if (!leftUserId) return;
      const pc = pcsRef.current.get(leftUserId);
      if (pc) {
        pc.close();
        pcsRef.current.delete(leftUserId);
      }
      pendingIceRef.current.delete(leftUserId);
      setRemoteStreams((prev) => {
        const next = { ...prev };
        delete next[leftUserId];
        return next;
      });
    }
  }, [latestWsEvent, groupId, user.id]);

  async function handleJoinCall(audioOnly = false) {
    if (!canCollaborate || joining || inCall) return;
    setJoining(true);
    setCallError('');
    try {
      let stream: MediaStream | null = null;
      let startVideoOff = audioOnly;
      let startAudioMuted = false;

      if (navigator.mediaDevices?.getUserMedia) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: audioOnly ? false : { width: { ideal: 1280 }, height: { ideal: 720 } },
          });
        } catch {
          // Fallback to audio-only if camera hardware/permission is unavailable
          try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
            startVideoOff = true;
          } catch {
            stream = null;
            startVideoOff = true;
            startAudioMuted = true;
          }
        }
      } else {
        startVideoOff = true;
        startAudioMuted = true;
      }

      localStreamRef.current = stream;
      audioMutedRef.current = startAudioMuted;
      videoOffRef.current = startVideoOff;
      setAudioMuted(startAudioMuted);
      setVideoOff(startVideoOff);

      const sent = sendWsMessage({
        event: 'rtc:join',
        groupId,
        audioMuted: startAudioMuted,
        videoOff: startVideoOff,
        screenSharing: false,
      });
      if (!sent) {
        throw new Error('Live WebSocket connection is reconnecting. Please try again in a moment.');
      }

      inCallRef.current = true;
      setInCall(true);
      if (!stream) {
        setCallError('Camera/microphone permissions were unavailable — joined in listen & screen-view mode.');
      }
    } catch (err) {
      cleanupCallResources(false);
      setCallError(err instanceof Error ? err.message : 'Unable to start video call.');
    } finally {
      setJoining(false);
    }
  }

  function toggleMute() {
    const nextMuted = !audioMutedRef.current;
    audioMutedRef.current = nextMuted;
    setAudioMuted(nextMuted);
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = !nextMuted;
      });
    }
    sendWsMessage({
      event: 'rtc:media-state',
      groupId,
      audioMuted: nextMuted,
      videoOff: videoOffRef.current,
      screenSharing: screenSharingRef.current,
    });
  }

  async function toggleCamera() {
    const nextOff = !videoOffRef.current;
    if (!nextOff && localStreamRef.current && localStreamRef.current.getVideoTracks().length === 0) {
      try {
        const cam = await navigator.mediaDevices.getUserMedia({ video: true });
        const camTrack = cam.getVideoTracks()[0];
        if (camTrack && localStreamRef.current) {
          localStreamRef.current.addTrack(camTrack);
          for (const pc of pcsRef.current.values()) {
            pc.addTrack(camTrack, localStreamRef.current);
          }
        }
      } catch {
        setCallError('Camera permission denied or no camera device detected.');
        return;
      }
    }
    videoOffRef.current = nextOff;
    setVideoOff(nextOff);
    if (localStreamRef.current) {
      localStreamRef.current.getVideoTracks().forEach((t) => {
        t.enabled = !nextOff;
      });
    }
    sendWsMessage({
      event: 'rtc:media-state',
      groupId,
      audioMuted: audioMutedRef.current,
      videoOff: nextOff,
      screenSharing: screenSharingRef.current,
    });
  }

  async function toggleScreenShare() {
    if (!inCallRef.current) return;
    if (screenSharingRef.current) {
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((t) => t.stop());
        screenStreamRef.current = null;
      }
      const camTrack = localStreamRef.current?.getVideoTracks()[0] || null;
      for (const pc of pcsRef.current.values()) {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          void sender.replaceTrack(camTrack);
        }
      }
      screenSharingRef.current = false;
      setScreenSharing(false);
      sendWsMessage({
        event: 'rtc:media-state',
        groupId,
        audioMuted: audioMutedRef.current,
        videoOff: videoOffRef.current,
        screenSharing: false,
      });
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return;
      screenStreamRef.current = displayStream;
      for (const pc of pcsRef.current.values()) {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          await sender.replaceTrack(screenTrack);
        } else {
          pc.addTrack(screenTrack, displayStream);
        }
      }
      screenTrack.onended = () => {
        if (screenSharingRef.current) {
          void toggleScreenShare();
        }
      };
      screenSharingRef.current = true;
      setScreenSharing(true);
      sendWsMessage({
        event: 'rtc:media-state',
        groupId,
        audioMuted: audioMutedRef.current,
        videoOff: videoOffRef.current,
        screenSharing: true,
      });
    } catch {
      setCallError('Screen sharing was cancelled or is not supported in this browser.');
    }
  }

  const remotePeers = activeCallPeers.filter((p) => p.userId !== user.id);

  return (
    <div className="rounded-2xl bg-slate-950 text-white border border-slate-800 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center">
            <Video className="w-4 h-4 text-blue-400" />
          </div>
          <div>
            <div className="text-sm font-semibold flex items-center gap-2">
              <span>Group Video Call (WebRTC)</span>
              {activeCallPeers.length > 0 && (
                <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 text-[10px] font-semibold">
                  {activeCallPeers.length} live
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400">
              Peer-to-peer live video, audio &amp; past-paper screen sharing for active members
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!inCall ? (
            <>
              <button
                type="button"
                disabled={!canCollaborate || joining}
                onClick={() => void handleJoinCall(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-xs font-medium"
              >
                <Video className="w-3.5 h-3.5" />
                <span>{joining ? 'Connecting...' : 'Join Video Call'}</span>
              </button>
              <button
                type="button"
                disabled={!canCollaborate || joining}
                onClick={() => void handleJoinCall(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-xs font-medium border border-slate-700"
              >
                <Mic className="w-3.5 h-3.5" />
                <span>Audio Only</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={toggleMute}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border ${
                  audioMuted
                    ? 'bg-red-600/20 border-red-500/50 text-red-200'
                    : 'bg-slate-800 border-slate-700 text-white hover:bg-slate-700'
                }`}
              >
                {audioMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                <span>{audioMuted ? 'Unmute' : 'Mute'}</span>
              </button>
              <button
                type="button"
                onClick={() => void toggleCamera()}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border ${
                  videoOff
                    ? 'bg-amber-600/20 border-amber-500/50 text-amber-200'
                    : 'bg-slate-800 border-slate-700 text-white hover:bg-slate-700'
                }`}
              >
                {videoOff ? <VideoOff className="w-3.5 h-3.5" /> : <Video className="w-3.5 h-3.5" />}
                <span>{videoOff ? 'Start Cam' : 'Cam Off'}</span>
              </button>
              <button
                type="button"
                onClick={() => void toggleScreenShare()}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border ${
                  screenSharing
                    ? 'bg-blue-600 border-blue-500 text-white'
                    : 'bg-slate-800 border-slate-700 text-white hover:bg-slate-700'
                }`}
              >
                {screenSharing ? <MonitorOff className="w-3.5 h-3.5" /> : <Monitor className="w-3.5 h-3.5" />}
                <span>{screenSharing ? 'Stop Share' : 'Share Screen'}</span>
              </button>
              <button
                type="button"
                onClick={() => cleanupCallResources(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-xs font-medium"
              >
                <PhoneOff className="w-3.5 h-3.5" />
                <span>Leave Call</span>
              </button>
            </>
          )}
        </div>
      </div>

      {callError && (
        <div className="px-3 py-2 rounded-xl bg-amber-950/60 border border-amber-700/50 text-amber-200 text-xs">
          {callError}
        </div>
      )}

      {(inCall || activeCallPeers.length > 0) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {inCall && (
            <div className="relative rounded-2xl overflow-hidden bg-slate-900 border-2 border-blue-500/60 aspect-video flex items-center justify-center">
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className={`w-full h-full object-cover ${
                  (!videoOff && localStreamRef.current?.getVideoTracks().some((t) => t.enabled)) || screenSharing
                    ? 'block'
                    : 'hidden'
                }`}
              />
              {videoOff && !screenSharing && (
                <div className="flex flex-col items-center gap-2 p-4 text-center">
                  <img
                    src={user.avatar_url || '/src/assets/images/avatar_student_male_1796548481406.jpg'}
                    alt={user.full_name}
                    referrerPolicy="no-referrer"
                    className="w-12 h-12 rounded-full object-cover border-2 border-blue-400"
                  />
                  <span className="text-xs font-medium text-white">{user.full_name} (You)</span>
                  <span className="text-[10px] text-slate-400">Camera off</span>
                </div>
              )}
              <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between px-2.5 py-1 rounded-lg bg-slate-950/75 backdrop-blur-sm text-[11px]">
                <span className="font-medium truncate">
                  {user.full_name} (You){screenSharing ? ' · Sharing' : ''}
                </span>
                {audioMuted ? (
                  <MicOff className="w-3.5 h-3.5 text-red-400 shrink-0" />
                ) : (
                  <Mic className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                )}
              </div>
            </div>
          )}

          {remotePeers.map((peer) => (
            <RemoteVideoTile key={peer.userId} peer={peer} stream={remoteStreams[peer.userId]} />
          ))}
        </div>
      )}
    </div>
  );
};
