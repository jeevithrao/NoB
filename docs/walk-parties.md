# Footnotes walking parties

## Walker flow

1. Open the same published walk on each person's own account. Each needs their own free or paid entitlement.
2. Download the walk and reach its starting checkpoint. Choose Start walk.
3. The host chooses Create a party, then Share code. Other walkers select Join with the same code before starting the narration.
4. Each party member starts their own player. The party panel shows member checkpoint counts and completion status (refreshed about every five seconds when connected). It does not expose coordinates, emails, private photos, or answers.
5. Reach the current checkpoint. Listen until the audio ends (the browser requires at least 90% playback coverage to prevent a direct seek-to-end unlock).
6. The server releases only quests from checkpoints whose arrival and audio-finished events are synced. The player displays only the current checkpoint. Complete or skip its quests before advancing. A new checkpoint's prompt cannot be downloaded offline until its audio completion is synchronized; previously unlocked quests can still queue answers offline.

## Quest authoring

Solo walkers receive all authored quests at each checkpoint. Party members receive one authored variant per checkpoint, assigned in stable order using their join slot. Add at least as many meaningful variants at each checkpoint as expected party members to make every assignment unique. With fewer variants, assignments repeat; the app never makes up questions or answers. The final stamp counts the quests assigned to that walker.

## Operational notes

A party allows up to eight sessions, tied to the same published version. New joins expire after 24 hours or when the host finishes. Party membership cannot be changed after joining in this version; this keeps assignment and stamps stable. There is no host-controlled audio or mandatory lockstep GPS. Clients share checkpoint counts, not continuous live locations. GPS and listening events are client reported, not tamper-proof attestation.

The 0019 migration is additive and preserves existing walks. Test with two distinct accounts on one free published walk with at least two quests at one checkpoint. Confirm that another user's arrival, listening or completion never unlocks your own quest.
