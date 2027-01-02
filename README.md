# Softwaresfast - Professional Software Development Website

## Overview

Softwaresfast is a professional web presence for a software development company that specializes in building software applications for real clients **within timeline, budget, and scope**.

## Website Features

### 1. **Hero Section**
- Compelling headline and tagline
- Call-to-action buttons
- Key statistics highlighting company achievements
  - 100% On-Time Delivery
  - 50+ Projects Completed
  - 30+ Happy Clients
  - 5+ Years Experience

### 2. **Services Section**
Comprehensive list of services:
- **Web Development** - Custom web applications with modern technologies
- **Mobile Apps** - Native and cross-platform applications
- **Cloud Solutions** - Scalable infrastructure and deployment
- **Backend Development** - Robust APIs and server-side solutions
- **UI/UX Design** - Beautiful and intuitive interfaces
- **Quality Assurance** - Comprehensive testing and QA

### 3. **About Section**
- Company mission and values
- Key differentiators
- Agile development approach
- Focus on communication and quality

### 4. **Development Process**
6-step methodology:
1. Discovery & Planning
2. Design & Architecture
3. Development
4. Testing & QA
5. Deployment
6. Support & Maintenance

### 5. **Portfolio Section**
Showcase of recent projects:
- E-Commerce Platform
- Business Analytics Tool
- Fitness Tracking App
- Project Management System
- Healthcare Management
- Learning Management System

### 6. **Guarantees Section**
Core commitments:
- ✓ On-Time Delivery
- ✓ Budget Adherence
- ✓ Scope Management
- ✓ Quality Assurance

### 7. **Contact Section**
- Contact information (address, phone, email)
- Business hours
- Contact form for inquiries
- Service selection dropdown

### 8. **Footer**
- Quick links
- Services directory
- Social media links
- Copyright information

## Technical Stack

### Frontend
- **HTML5** - Semantic markup
- **CSS3** - Modern styling with gradients, animations, and responsive design
- **JavaScript (Vanilla + Supabase client for the classroom)** - Interactive features and static-site classroom access

### Classroom backend
- **Supabase Auth** - Classroom email/password sign-in
- **Supabase Postgres** - Classroom posts, comments, replies, and memberships
- **Row Level Security** - Database-enforced classroom membership and instructor permissions

See [SUPABASE.md](SUPABASE.md) for project setup, SQL, configuration, and trusted membership management. The enrollment page and manual enrollment process are unchanged.

### Features
- **Responsive Design** - Mobile-first approach with breakpoints at 768px and 480px
- **Mobile Navigation** - Hamburger menu for mobile devices
- **Smooth Scrolling** - Navigation links with smooth scroll behavior
- **Form Validation** - Client-side form validation
- **Intersection Observer** - Scroll animations for visual engagement
- **Counter Animation** - Animated statistics display
- **Modern Gradients** - Eye-catching gradient effects throughout

## File Structure

```
├── index.html          # Main HTML file
├── styles.css          # All styling and responsive design
├── script.js           # JavaScript for interactivity
└── README.md           # This file
```

## Color Scheme

- **Primary Color**: #667eea (Purple-blue)
- **Secondary Color**: #764ba2 (Deep purple)
- **Accent Color**: #f5576c (Red-pink)
- **Text Color**: #333 (Dark gray)
- **Background**: #f8f9fa (Light gray)
- **White**: #ffffff

## Key CSS Features

1. **CSS Variables** - Easy theme customization
2. **Flexbox & Grid** - Modern layout techniques
3. **Animations** - Smooth transitions and keyframe animations
4. **Media Queries** - Responsive breakpoints
5. **Box Shadows** - Depth and elevation
6. **Gradients** - Beautiful gradient backgrounds

## JavaScript Functionality

1. **Mobile Menu Toggle** - Hamburger menu for mobile devices
2. **Form Submission** - Handles contact form submissions
3. **Smooth Scroll** - Navigation with smooth scroll behavior
4. **Scroll Animations** - Elements animate when they come into view
5. **Counter Animation** - Statistics count up when section is visible
6. **Navbar Effects** - Dynamic navbar behavior on scroll

## Responsive Breakpoints

- **Desktop**: > 768px
- **Tablet**: 480px - 768px
- **Mobile**: < 480px

## Getting Started

### Local Development

1. Clone the repository:
```bash
git clone https://github.com/jinalegwu/softwaresfast.git
```

2. Navigate to the project directory:
```bash
cd softwaresfast
```

3. Open the `index.html` file in your browser for the static marketing pages:
```bash
open index.html
```

Or use a local server:
```bash
python -m http.server 8000
# Then visit http://localhost:8000
```

## Deployment

### GitHub Pages
1. Push code to `main` branch
2. Go to repository Settings → Pages
3. Select `main` branch as source
4. Configure Supabase as described in [SUPABASE.md](SUPABASE.md) for the classroom sign-in and feed.

The Node backend still serves existing enrollment/reviewer/attendance API routes when deployed on a Node host. GitHub Pages does not run that backend; this Supabase classroom implementation does not require it.

## Customization Guide

### Change Brand Colors
Edit CSS variables in `styles.css`:
```css
:root {
    --primary-color: #667eea;
    --secondary-color: #764ba2;
    --accent-color: #f5576c;
    /* ... more colors ... */
}
```

### Update Content
1. Edit company name, description, and services in `index.html`
2. Update contact information in the contact section
3. Replace portfolio projects with actual company work
4. Update social media links

### Add More Sections
1. Add new HTML section in `index.html`
2. Create corresponding CSS in `styles.css`
3. Add navigation link in the navbar
4. Add smooth scroll behavior in `script.js` (already automatic)

### Modify Portfolio
Replace portfolio items with your actual projects:
- Update project titles and descriptions
- Change technology tags
- Modify gradient backgrounds
- Update project icons

## Browser Support

- Chrome (latest)
- Firefox (latest)
- Safari (latest)
- Edge (latest)
- Mobile browsers (iOS Safari, Chrome Mobile)

## Performance Optimization

- Lightweight CSS (no frameworks)
- Vanilla JavaScript (no dependencies)
- Optimized animations using CSS transforms
- Lazy loading with Intersection Observer
- Responsive images and icons (Font Awesome)

## SEO Features

- Semantic HTML5 structure
- Meta descriptions and viewport settings
- Proper heading hierarchy
- Alt attributes for icons
- Mobile-friendly responsive design
- Clear site structure for search engines

## Future Enhancements

- [ ] Blog section
- [ ] Testimonials/Reviews section
- [ ] Team member profiles
- [ ] Case studies with detailed project breakdowns
- [ ] Pricing plans
- [ ] Client login portal
- [ ] Project tracking dashboard
- [ ] CMS integration
- [ ] Email notification system
- [ ] Live chat support
- [ ] API integration
- [ ] Analytics integration

## Contributing

To suggest improvements or report issues:
1. Create an issue on GitHub
2. Describe the feature or bug in detail
3. Submit a pull request with your changes

## License

MIT License - Feel free to use this template for your projects.

## Support

For questions or support regarding the website:
- Email: info@softwaresfast.com
- Open an issue on GitHub

## Changelog

### Version 1.0 (Initial Release)
- Launched complete professional website
- Responsive design for all devices
- Interactive contact form
- Service showcase
- Portfolio section
- About company section
- Process timeline
- Company guarantees
- Footer with social links

---

**Made with ❤️ by Softwaresfast**