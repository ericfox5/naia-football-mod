// Build-time helper for the installer wizard (compiled and run by build-shell.mjs; not shipped).
//   mkart <logo.png> <out-logo.png> <out.ico>
// From the mod's logo (a PNG with a transparent background) it writes
//   - the sidebar picture: the logo cropped to what is drawn, 400 px wide
//   - the icon: the same picture centred on a transparent square at 16, 24, 32, 48, 64 and 256 px
//     (256 as PNG, the smaller ones as 32-bit bitmaps, which every Windows icon reader takes)
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

static class MkArt
{
    static int Main(string[] a)
    {
        if (a.Length != 3) { Console.Error.WriteLine("usage: mkart <logo.png> <out-logo.png> <out.ico>"); return 2; }
        using (var src = new Bitmap(a[0]))
        {
            var box = Bounds(src);
            if (box.Width < 8 || box.Height < 8) { Console.Error.WriteLine(a[0] + ": nothing drawn in it"); return 1; }
            using (var crop = src.Clone(box, PixelFormat.Format32bppArgb))
            {
                int w = Math.Min(400, crop.Width), h = (int)Math.Round(crop.Height * (double)w / crop.Width);
                using (var logo = Scale(crop, w, h, w, h)) logo.Save(a[1], ImageFormat.Png);
                var images = new List<byte[]>(); var sizes = new[] { 16, 24, 32, 48, 64, 256 };
                foreach (int s in sizes)
                {
                    double k = Math.Min((double)s / crop.Width, (double)s / crop.Height);
                    using (var b = Scale(crop, s, s, Math.Max(1, (int)Math.Round(crop.Width * k)), Math.Max(1, (int)Math.Round(crop.Height * k))))
                        images.Add(s == 256 ? Png(b) : Dib(b));
                }
                using (var f = new BinaryWriter(File.Create(a[2])))
                {
                    f.Write((ushort)0); f.Write((ushort)1); f.Write((ushort)sizes.Length);
                    int at = 6 + 16 * sizes.Length;
                    for (int i = 0; i < sizes.Length; i++)
                    {
                        f.Write((byte)(sizes[i] == 256 ? 0 : sizes[i])); f.Write((byte)(sizes[i] == 256 ? 0 : sizes[i])); f.Write((byte)0); f.Write((byte)0);
                        f.Write((ushort)1); f.Write((ushort)32); f.Write(images[i].Length); f.Write(at); at += images[i].Length;
                    }
                    foreach (var im in images) f.Write(im);
                }
                Console.WriteLine("logo " + w + "x" + h + ", icon " + string.Join("/", Array.ConvertAll(sizes, delegate(int s) { return s.ToString(); })));
            }
        }
        return 0;
    }

    // the box around every pixel that is not (nearly) transparent
    static Rectangle Bounds(Bitmap b)
    {
        int x0 = b.Width, y0 = b.Height, x1 = -1, y1 = -1;
        var d = b.LockBits(new Rectangle(0, 0, b.Width, b.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        var px = new byte[d.Stride * d.Height]; Marshal.Copy(d.Scan0, px, 0, px.Length); b.UnlockBits(d);
        for (int y = 0; y < b.Height; y++) for (int x = 0; x < b.Width; x++)
            if (px[y * d.Stride + x * 4 + 3] > 12) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        return x1 < 0 ? Rectangle.Empty : Rectangle.FromLTRB(x0, y0, x1 + 1, y1 + 1);
    }
    // src drawn w x h, centred on a transparent canvas
    static Bitmap Scale(Bitmap src, int canvasW, int canvasH, int w, int h)
    {
        var o = new Bitmap(canvasW, canvasH, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(o))
        using (var wrap = new ImageAttributes())
        {
            wrap.SetWrapMode(WrapMode.TileFlipXY);
            g.Clear(Color.Transparent); g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.PixelOffsetMode = PixelOffsetMode.HighQuality; g.CompositingQuality = CompositingQuality.HighQuality;
            g.DrawImage(src, new Rectangle((canvasW - w) / 2, (canvasH - h) / 2, w, h), 0, 0, src.Width, src.Height, GraphicsUnit.Pixel, wrap);
        }
        return o;
    }
    static byte[] Png(Bitmap b) { using (var m = new MemoryStream()) { b.Save(m, ImageFormat.Png); return m.ToArray(); } }
    // an icon's bitmap entry: BITMAPINFOHEADER (height doubled), BGRA rows bottom-up, then the 1-bit mask (all zero)
    static byte[] Dib(Bitmap b)
    {
        int s = b.Width, maskRow = ((s + 31) / 32) * 4;
        var d = b.LockBits(new Rectangle(0, 0, s, s), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        var px = new byte[d.Stride * s]; Marshal.Copy(d.Scan0, px, 0, px.Length); b.UnlockBits(d);
        using (var m = new MemoryStream())
        using (var w = new BinaryWriter(m))
        {
            w.Write(40); w.Write(s); w.Write(s * 2); w.Write((ushort)1); w.Write((ushort)32); w.Write(0); w.Write(s * s * 4 + maskRow * s); w.Write(0); w.Write(0); w.Write(0); w.Write(0);
            for (int y = s - 1; y >= 0; y--) w.Write(px, y * d.Stride, s * 4);
            w.Write(new byte[maskRow * s]);
            w.Flush(); return m.ToArray();
        }
    }
}
