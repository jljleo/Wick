------------------------- MODULE CodexRedelivery -------------------------
VARIABLES phase, unknown, following, connected, retained, sent
vars == <<phase, unknown, following, connected, retained, sent>>

Init ==
  /\ phase = "unknown"
  /\ unknown = TRUE /\ following = TRUE /\ connected = TRUE /\ retained = TRUE
  /\ sent = "none"

\* retry() is for one original dispatch, confirmed with its original image.
Confirm ==
  /\ phase = "unknown" /\ following /\ connected /\ retained /\ unknown
  /\ phase' = "reading"
  /\ UNCHANGED <<unknown, following, connected, retained, sent>>

\* recover() and #supplement share the thread lock. No receipt writes during resume.
Match ==
  /\ phase \in {"unknown", "reading"} /\ unknown /\ following /\ connected
  /\ unknown' = FALSE /\ retained' = FALSE
  /\ UNCHANGED <<phase, following, connected, sent>>

Resume ==
  /\ phase = "reading" /\ unknown /\ following /\ connected /\ retained
  /\ phase' = "resuming"
  /\ UNCHANGED <<unknown, following, connected, retained, sent>>

Expire ==
  /\ retained /\ retained' = FALSE
  /\ UNCHANGED <<phase, unknown, following, connected, sent>>

Stop ==
  /\ following /\ following' = FALSE /\ retained' = FALSE
  /\ UNCHANGED <<phase, unknown, connected, sent>>

Disconnect ==
  /\ connected /\ connected' = FALSE /\ retained' = FALSE
  /\ UNCHANGED <<phase, unknown, following, sent>>

\* #send rechecks consent, follow state and input before recording and calling sendTurn.
Send ==
  /\ phase = "resuming"
  /\ connected /\ following /\ retained
  /\ sent' = IF connected /\ following /\ retained /\ unknown THEN "valid" ELSE "stale"
  /\ phase' = "sent" /\ retained' = FALSE
  /\ UNCHANGED <<unknown, following, connected>>

Done == /\ phase = "sent" \/ ~unknown \/ ~retained
        /\ UNCHANGED vars
Next ==
  \/ Confirm
  \/ Match
  \/ Resume
  \/ Expire
  \/ Stop
  \/ Disconnect
  \/ Send
  \/ Done
Spec == Init /\ [][Next]_vars
NoStaleSend == sent # "stale"
=========================================================================
