-- Channels that do not play outside YouTube, as listeners' own players found
-- them. See ADR 0038.

-- One account's word that a channel stayed silent: its player asked for the
-- channel's uploads, waited, heard nothing, and another channel played after.
-- One row per account and channel, so nobody counts twice; a later report
-- moves its day.
CREATE TABLE channel_silence (
    user_id     integer NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    -- The channel by its uploads playlist, which is what the player is given.
    channel     text    NOT NULL CHECK (channel ~ '^UU[A-Za-z0-9_-]{22}$'),
    reported_on date    NOT NULL DEFAULT current_date,
    PRIMARY KEY (channel, user_id)
);

CREATE INDEX channel_silence_user_idx ON channel_silence (user_id);

-- The channels nobody is offered: silent for three accounts with a confirmed
-- address, each within the last thirty days. Three, so that no one person can
-- take a star off the air; thirty days, so that a channel opened again comes
-- back by itself.
CREATE VIEW silent_channel AS
SELECT s.channel
FROM channel_silence s
JOIN app_user u ON u.id = s.user_id AND u.email_confirmed_at IS NOT NULL
WHERE s.reported_on > current_date - 30
GROUP BY s.channel
HAVING count(*) >= 3;
